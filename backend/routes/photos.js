const express = require('express');
const crypto = require('crypto');
const path = require('path');
const multer = require('multer');
const pool = require('../db/pool');
const { audit } = require('../services/audit');
const { requireRole } = require('../middleware/auth');
const access = require('../services/access');
const { validate, toId } = require('../validators/common');
const { stripJpegMetadata } = require('../services/imageMeta');
const files = require('../services/fileStore');

const router = express.Router();
const READERS = ['Administrator', 'Property Owner', 'Property Manager', 'Leasing Officer', 'Accountant'];
const MANAGER = 'Property Manager';
const MAX_BYTES = files.maxBytes(5 * 1024 * 1024);   // 4 MB on the cloud instance
const MAX_PHOTOS = 10;
const UPLOAD_ROOT = path.resolve(process.env.UPLOAD_DIR || './uploads', 'properties');
const me = (req) => req.session.user;
const bad = (res, errors) => res.status(400).json({ error: 'Validation failed.', details: errors });
const PHOTO_COLS = `ph.photo_id, ph.property_id, ph.caption, ph.mime_type, ph.size_bytes, ph.sort_order, ph.is_cover, ph.uploaded_at`;

const uploader = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1, fields: 3, fieldSize: 1000 } });
function receive(req, res, next) {
  uploader.single('file')(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: `The photo is too large (maximum ${files.mb(MAX_BYTES)}).` });
    res.status(400).json({ error: 'Upload failed. Send exactly one file in the "file" field.' });
  });
}

// File type from the first bytes, never from the name
function sniff(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: '.jpg' };
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: '.png' };
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return { mime: 'image/webp', ext: '.webp' };
  return null;
}
const safeName = (n) => (path.basename(String(n || 'photo').replace(/\\/g, '/')).replace(/[^\w.\- ()]/g, '_').slice(0, 120)) || 'photo';

// Only the property's assigned Property Manager may change photos (same rule as buildings and units)
async function gateWrite(req, res, propertyId) {
  if (await access.canWriteProperty(me(req), propertyId)) return true;
  const visible = await access.loadVisibleProperty(me(req), propertyId);
  await audit({ actorId: me(req).id, action: 'ACCESS_DENIED', outcome: 'DENIED', ip: req.ip,
                entityType: 'property', entityId: propertyId, details: { method: req.method, path: req.originalUrl } });
  res.status(visible ? 403 : 404).json({ error: visible ? 'You do not have permission to do that.' : 'Not found.' });
  return false;
}
async function withTx(fn) {
  const c = await pool.connect();
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
}
const httpErr = (status, message) => Object.assign(new Error(message), { status, expose: true });
const sendErr = (res, e, next) => (e.expose ? res.status(e.status).json({ error: e.message }) : next(e));
// A visible (not removed) photo and its property, or null
async function loadPhoto(id) {
  // Not ph.*: file_data (the image itself, cloud instance) is read only when the image is sent
  const r = await pool.query(`SELECT ph.photo_id, ph.property_id, ph.stored_filename, ph.mime_type, ph.sha256, ph.is_cover,
                                     p.archived_at AS property_archived_at FROM property_photos ph
                              JOIN properties p ON p.property_id = ph.property_id WHERE ph.photo_id = $1 AND ph.removed_at IS NULL`, [id]);
  return r.rows[0] || null;
}

router.post('/properties/:id/photos', requireRole(MANAGER), receive, async (req, res, next) => {
  let cleanup = null;
  try {
    const propertyId = toId(req.params.id);
    if (!propertyId) return res.status(400).json({ error: 'Invalid id.' });
    if (!(await gateWrite(req, res, propertyId))) return;
    const { values: v, errors } = validate(req.body, { caption: { type: 'text', max: 150, label: 'Caption' } });
    if (!req.file) errors.push('Attach a photo in the "file" field.');
    if (errors.length) return bad(res, errors);
    const kind = sniff(req.file.buffer);
    if (!kind) return res.status(400).json({ error: 'Only JPEG, PNG and WebP photos are accepted.' });
    const data = kind.mime === 'image/jpeg' ? stripJpegMetadata(req.file.buffer) : req.file.buffer;
    if (!data) return res.status(400).json({ error: 'This JPEG file could not be read. Try saving it again or use a PNG.' });

    const stored = crypto.randomUUID() + kind.ext;
    const row = await withTx(async (db) => {
      const p = (await db.query('SELECT archived_at FROM properties WHERE property_id = $1 FOR UPDATE', [propertyId])).rows[0];
      if (p.archived_at) throw httpErr(409, 'Cannot add photos to an archived property.');
      const cur = (await db.query(`SELECT COUNT(*)::int AS n, COALESCE(MAX(sort_order), 0) AS top, BOOL_OR(is_cover) AS has_cover
                                   FROM property_photos WHERE property_id = $1 AND removed_at IS NULL`, [propertyId])).rows[0];
      if (cur.n >= MAX_PHOTOS) throw httpErr(409, `This property already has ${MAX_PHOTOS} photos. Remove one first.`);
      const saved = await files.save(UPLOAD_ROOT, stored, data);
      cleanup = saved.cleanup;
      const sha = crypto.createHash('sha256').update(data).digest('hex');
      const r = await db.query(
        `INSERT INTO property_photos (property_id, stored_filename, original_filename, mime_type, size_bytes, sha256, caption, sort_order, is_cover, uploaded_by, file_data)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING photo_id, property_id, caption, mime_type, size_bytes, sort_order, is_cover, uploaded_at`,
        [propertyId, stored, safeName(req.file.originalname), kind.mime, data.length, sha, v.caption || null, cur.top + 1, !cur.has_cover, me(req).id, saved.fileData]);
      return r.rows[0];
    });
    cleanup = null;
    await audit({ actorId: me(req).id, action: 'PHOTO_UPLOADED', entityType: 'property_photo', entityId: row.photo_id, ip: req.ip,
                  details: { property_id: propertyId, mime: kind.mime, size: row.size_bytes } });
    res.status(201).json({ data: row });
  } catch (e) {
    if (cleanup) cleanup();
    sendErr(res, e, next);
  }
});

router.get('/properties/:id/photos', requireRole(...READERS), async (req, res, next) => {
  try {
    const propertyId = toId(req.params.id);
    if (!propertyId) return res.status(400).json({ error: 'Invalid id.' });
    if (!(await access.loadVisibleProperty(me(req), propertyId))) return res.status(404).json({ error: 'Not found.' });
    const r = await pool.query(`SELECT ${PHOTO_COLS} FROM property_photos ph
                                WHERE ph.property_id = $1 AND ph.removed_at IS NULL ORDER BY ph.sort_order, ph.photo_id`, [propertyId]);
    res.json({ data: r.rows, max: MAX_PHOTOS });
  } catch (e) { next(e); }
});

// The image itself, shown inside the page; only to users who may see the property
router.get('/property-photos/:id', requireRole(...READERS), async (req, res, next) => {
  try {
    const id = toId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid id.' });
    const ph = await loadPhoto(id);
    if (!ph || !(await access.loadVisibleProperty(me(req), ph.property_id))) return res.status(404).json({ error: 'Not found.' });
    const { file_data } = (await pool.query('SELECT file_data FROM property_photos WHERE photo_id = $1', [id])).rows[0];
    const buf = await files.read(UPLOAD_ROOT, { ...ph, file_data });
    if (!buf) return res.status(410).json({ error: 'The stored photo is missing. Contact an administrator.' });
    if (crypto.createHash('sha256').update(buf).digest('hex') !== ph.sha256) {
      await audit({ actorId: me(req).id, action: 'PHOTO_INTEGRITY_FAILURE', outcome: 'FAILURE', entityType: 'property_photo', entityId: id, ip: req.ip });
      return res.status(500).json({ error: 'The stored photo failed its integrity check. Contact an administrator.' });
    }
    res.setHeader('Content-Type', ph.mime_type);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'private, no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(buf);
  } catch (e) { next(e); }
});

// Caption, cover and order. Body: { caption } and/or { cover: true } and/or { move: 'earlier' | 'later' }
router.put('/property-photos/:id', requireRole(MANAGER), async (req, res, next) => {
  try {
    const id = toId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid id.' });
    const ph = await loadPhoto(id);
    if (!ph) return res.status(404).json({ error: 'Not found.' });
    if (!(await gateWrite(req, res, ph.property_id))) return;
    const body = req.body || {};
    const { values: v, errors } = validate(body, { caption: { type: 'text', max: 150, label: 'Caption' } });
    if (body.cover !== undefined && body.cover !== true) errors.push('cover must be true.');
    if (body.move !== undefined && !['earlier', 'later'].includes(body.move)) errors.push('move must be "earlier" or "later".');
    if (body.caption === undefined && body.cover === undefined && body.move === undefined) errors.push('Nothing to change.');
    if (errors.length) return bad(res, errors);
    if (ph.property_archived_at) return res.status(409).json({ error: 'Photos of an archived property cannot be changed.' });

    const changes = await withTx(async (db) => {
      await db.query('SELECT 1 FROM properties WHERE property_id = $1 FOR UPDATE', [ph.property_id]);
      const done = {};
      if (body.caption !== undefined) {
        await db.query('UPDATE property_photos SET caption = $2 WHERE photo_id = $1', [id, v.caption || null]);
        done.caption = v.caption || null;
      }
      if (body.cover === true && !ph.is_cover) {
        await db.query('UPDATE property_photos SET is_cover = FALSE WHERE property_id = $1 AND is_cover', [ph.property_id]);
        await db.query('UPDATE property_photos SET is_cover = TRUE WHERE photo_id = $1', [id]);
        done.cover = true;
      }
      if (body.move) {
        const earlier = body.move === 'earlier';
        const cur = (await db.query('SELECT sort_order FROM property_photos WHERE photo_id = $1', [id])).rows[0].sort_order;
        const nb = (await db.query(
          `SELECT photo_id, sort_order FROM property_photos WHERE property_id = $1 AND removed_at IS NULL AND photo_id <> $2
             AND (sort_order ${earlier ? '<' : '>'} $3 OR (sort_order = $3 AND photo_id ${earlier ? '<' : '>'} $2))
           ORDER BY sort_order ${earlier ? 'DESC' : 'ASC'}, photo_id ${earlier ? 'DESC' : 'ASC'} LIMIT 1`, [ph.property_id, id, cur])).rows[0];
        if (nb) {
          const target = nb.sort_order === cur ? cur + (earlier ? -1 : 1) : nb.sort_order;
          await db.query('UPDATE property_photos SET sort_order = $2 WHERE photo_id = $1', [id, target]);
          await db.query('UPDATE property_photos SET sort_order = $2 WHERE photo_id = $1', [nb.photo_id, cur]);
          done.move = body.move;
        }
      }
      return done;
    });
    if (Object.keys(changes).length) {
      await audit({ actorId: me(req).id, action: 'PHOTO_UPDATED', entityType: 'property_photo', entityId: id, ip: req.ip,
                    details: { property_id: ph.property_id, ...changes } });
    }
    const r = await pool.query(`SELECT ${PHOTO_COLS} FROM property_photos ph WHERE ph.photo_id = $1`, [id]);
    res.json({ data: r.rows[0] });
  } catch (e) { sendErr(res, e, next); }
});

// Hides the photo (records and files are kept). The next photo becomes the cover if needed.
router.post('/property-photos/:id/remove', requireRole(MANAGER), async (req, res, next) => {
  try {
    const id = toId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid id.' });
    const ph = await loadPhoto(id);
    if (!ph) return res.status(404).json({ error: 'Not found.' });
    if (!(await gateWrite(req, res, ph.property_id))) return;
    if (ph.property_archived_at) return res.status(409).json({ error: 'Photos of an archived property cannot be changed.' });
    await withTx(async (db) => {
      await db.query('SELECT 1 FROM properties WHERE property_id = $1 FOR UPDATE', [ph.property_id]);
      const r = await db.query(`UPDATE property_photos SET removed_at = now(), removed_by = $2, is_cover = FALSE
                                WHERE photo_id = $1 AND removed_at IS NULL RETURNING is_cover`, [id, me(req).id]);
      if (!r.rowCount) throw httpErr(404, 'Not found.');
      if (ph.is_cover) {
        await db.query(`UPDATE property_photos SET is_cover = TRUE WHERE photo_id = (
                          SELECT photo_id FROM property_photos WHERE property_id = $1 AND removed_at IS NULL
                          ORDER BY sort_order, photo_id LIMIT 1)`, [ph.property_id]);
      }
    });
    await audit({ actorId: me(req).id, action: 'PHOTO_REMOVED', entityType: 'property_photo', entityId: id, ip: req.ip,
                  details: { property_id: ph.property_id } });
    res.json({ ok: true });
  } catch (e) { sendErr(res, e, next); }
});

module.exports = router;
