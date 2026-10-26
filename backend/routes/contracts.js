// Contract documents attached to leases. Mounted at /api
// Files live OUTSIDE the public web folder, under random names, and are only served through an authorized route.
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const pool = require('../db/pool');
const { audit } = require('../services/audit');
const { requireRole } = require('../middleware/auth');
const { leaseVisibility } = require('../services/leasingAccess');
const { validate, toId } = require('../validators/common');

const router = express.Router();
const MAX_BYTES = 10 * 1024 * 1024;
const UPLOAD_ROOT = path.resolve(process.env.UPLOAD_DIR || './uploads', 'contracts');
const STAFF = ['Property Manager', 'Leasing Officer'];
const READERS = ['Tenant', ...STAFF];
const me = (req) => req.session.user;

const uploader = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1, fields: 5, fieldSize: 2000 } });
function receive(req, res, next) {
  uploader.single('file')(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'The file is too large (maximum 10 MB).' });
    res.status(400).json({ error: 'Upload failed. Send exactly one file in the "file" field.' });
  });
}

// Decide the type from the file's own bytes, never from the name or the browser's claim
function sniff(buf) {
  if (buf.length < 8) return null;
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return { mime: 'application/pdf', ext: '.pdf' };
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: '.png' };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: '.jpg' };
  return null;
}
const safeName = (n) => (path.basename(String(n || 'file').replace(/\\/g, '/')).replace(/[^\w.\- ()]/g, '_').slice(0, 120)) || 'file';

async function loadLease(user, id) {
  const v = leaseVisibility(user, 2);
  const r = await pool.query(
    `SELECT l.lease_id FROM leases l JOIN tenants t ON t.tenant_id = l.tenant_id JOIN units un ON un.unit_id = l.unit_id
     JOIN buildings b ON b.building_id = un.building_id JOIN properties p ON p.property_id = b.property_id
     WHERE l.lease_id = $1 AND ${v.sql}`, [id, ...v.params]);
  return r.rows[0] || null;
}

router.post('/leases/:id/contracts', requireRole(...STAFF), receive, async (req, res, next) => {
  let fullPath = null;
  try {
    const leaseId = toId(req.params.id);
    if (!leaseId) return res.status(400).json({ error: 'Invalid id.' });
    const { values: v, errors } = validate(req.body, {
      title: { type: 'text', max: 150, required: true, label: 'Title' },
      signed_at: { type: 'date', label: 'Signed date' },
    });
    if (!req.file) errors.push('Attach a file in the "file" field.');
    if (errors.length) return res.status(400).json({ error: 'Validation failed.', details: errors });
    if (!(await loadLease(me(req), leaseId))) return res.status(404).json({ error: 'Not found.' });
    const kind = sniff(req.file.buffer);
    if (!kind) return res.status(400).json({ error: 'Only PDF, PNG and JPEG files are accepted.' });

    const stored = crypto.randomUUID() + kind.ext;
    fullPath = path.join(UPLOAD_ROOT, stored);
    await fs.promises.mkdir(UPLOAD_ROOT, { recursive: true });
    await fs.promises.writeFile(fullPath, req.file.buffer, { flag: 'wx', mode: 0o640 });
    const sha = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
    const ver = (await pool.query('SELECT COALESCE(MAX(version_no), 0) + 1 AS v FROM contracts WHERE lease_id = $1 AND title = $2', [leaseId, v.title])).rows[0].v;
    const r = await pool.query(
      `INSERT INTO contracts (lease_id, title, stored_filename, original_filename, mime_type, size_bytes, sha256, version_no, signed_at, uploaded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING contract_id, version_no, original_filename`,
      [leaseId, v.title, stored, safeName(req.file.originalname), kind.mime, req.file.size, sha, ver, v.signed_at, me(req).id]);
    fullPath = null;
    await audit({ actorId: me(req).id, action: 'CONTRACT_UPLOADED', entityType: 'contract', entityId: r.rows[0].contract_id, ip: req.ip, details: { lease_id: leaseId, version: ver } });
    res.status(201).json({ data: r.rows[0] });
  } catch (e) {
    if (fullPath) fs.promises.unlink(fullPath).catch(() => {});
    next(e);
  }
});

router.get('/leases/:id/contracts', requireRole(...READERS), async (req, res, next) => {
  try {
    const leaseId = toId(req.params.id);
    if (!leaseId) return res.status(400).json({ error: 'Invalid id.' });
    if (!(await loadLease(me(req), leaseId))) return res.status(404).json({ error: 'Not found.' });
    const r = await pool.query(
      `SELECT c.contract_id, c.title, c.version_no, c.original_filename, c.mime_type, c.size_bytes, c.signed_at, c.uploaded_at, u.full_name AS uploaded_by_name
       FROM contracts c JOIN users u ON u.user_id = c.uploaded_by WHERE c.lease_id = $1 ORDER BY c.title, c.version_no DESC`, [leaseId]);
    res.json({ data: r.rows });
  } catch (e) { next(e); }
});

router.get('/contracts/:id/download', requireRole(...READERS), async (req, res, next) => {
  try {
    const id = toId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid id.' });
    const c = (await pool.query('SELECT * FROM contracts WHERE contract_id = $1', [id])).rows[0];
    if (!c || !(await loadLease(me(req), c.lease_id))) return res.status(404).json({ error: 'Not found.' });
    const full = path.join(UPLOAD_ROOT, c.stored_filename);
    if (!full.startsWith(UPLOAD_ROOT + path.sep)) return res.status(404).json({ error: 'Not found.' });
    let buf;
    try { buf = await fs.promises.readFile(full); } catch { return res.status(410).json({ error: 'The stored file is missing. Contact an administrator.' }); }
    if (crypto.createHash('sha256').update(buf).digest('hex') !== c.sha256) {
      await audit({ actorId: me(req).id, action: 'CONTRACT_INTEGRITY_FAILURE', outcome: 'FAILURE', entityType: 'contract', entityId: id, ip: req.ip });
      return res.status(500).json({ error: 'The stored file failed its integrity check. Contact an administrator.' });
    }
    await audit({ actorId: me(req).id, action: 'CONTRACT_DOWNLOADED', entityType: 'contract', entityId: id, ip: req.ip });
    res.setHeader('Content-Type', c.mime_type);
    res.setHeader('Content-Disposition', `attachment; filename="${c.original_filename}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(buf);
  } catch (e) { next(e); }
});

module.exports = router;
