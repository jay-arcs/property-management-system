const express = require('express');
const pool = require('../db/pool');
const { audit } = require('../services/audit');
const { createNotice } = require('../services/notify');
const { requireAuth, requireRole } = require('../middleware/auth');
const { propertyFilter, loadVisibleProperty } = require('../services/access');
const { validate, paging, toId } = require('../validators/common');

const router = express.Router();
const NOTICE_TYPES = ['Rent Due', 'Lease Expiry', 'Maintenance', 'Inspection', 'General'];
const me = (req) => req.session.user;
const bad = (res, errors) => res.status(400).json({ error: 'Validation failed.', details: errors });

// My inbox
router.get('/notices', requireAuth, async (req, res, next) => {
  try {
    const { page, limit, offset } = paging(req.query);
    const where = ['nr.user_id = $1'];
    if (req.query.unread === 'true') where.push('nr.read_at IS NULL');
    const { rows } = await pool.query(
      `SELECT n.notice_id, n.notice_type, n.title, n.body, n.created_at, nr.read_at, COUNT(*) OVER()::int AS total
       FROM notice_recipients nr JOIN notices n ON n.notice_id = nr.notice_id
       WHERE ${where.join(' AND ')} ORDER BY n.created_at DESC, n.notice_id DESC LIMIT $2 OFFSET $3`, [me(req).id, limit, offset]);
    res.json({ data: rows.map(({ total, ...r }) => r), page, limit, total: rows[0] ? rows[0].total : 0 });
  } catch (e) { next(e); }
});

router.get('/notices/unread-count', requireAuth, async (req, res, next) => {
  try {
    const r = await pool.query('SELECT COUNT(*)::int AS n FROM notice_recipients WHERE user_id = $1 AND read_at IS NULL', [me(req).id]);
    res.json({ unread: r.rows[0].n });
  } catch (e) { next(e); }
});

// Notices I sent, with delivery/read counts
router.get('/notices/sent', requireRole('Property Manager'), async (req, res, next) => {
  try {
    const r = await pool.query(
      `SELECT n.notice_id, n.notice_type, n.title, n.created_at, COUNT(nr.user_id)::int AS recipients,
              COUNT(nr.read_at)::int AS read_count
       FROM notices n LEFT JOIN notice_recipients nr ON nr.notice_id = n.notice_id
       WHERE n.created_by = $1 GROUP BY n.notice_id ORDER BY n.created_at DESC LIMIT 100`, [me(req).id]);
    res.json({ data: r.rows });
  } catch (e) { next(e); }
});

router.post('/notices/:id/read', requireAuth, async (req, res, next) => {
  try {
    const id = toId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid id.' });
    const r = await pool.query('UPDATE notice_recipients SET read_at = COALESCE(read_at, now()) WHERE notice_id = $1 AND user_id = $2', [id, me(req).id]);
    if (!r.rowCount) return res.status(404).json({ error: 'Not found.' });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// Managers notify one tenant, or every tenant with an active lease on one of their properties.
// One tenant: only a tenant with a CURRENT Active lease on one of the manager's properties (P2: former tenants with only
// expired or terminated leases no longer receive ordinary notices). Anyone else gets 404, so nothing is revealed.
router.post('/notices', requireRole('Property Manager'), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, {
      notice_type: { type: 'enum', values: NOTICE_TYPES, required: true, label: 'Type' },
      title: { type: 'text', max: 150, required: true, label: 'Title' },
      body: { type: 'text', max: 2000, required: true, label: 'Message' },
      tenant_id: { type: 'id', label: 'Tenant' },
      property_id: { type: 'id', label: 'Property' },
    });
    if (!!v.tenant_id === !!v.property_id) errors.push('Choose either one tenant or one property.');
    if (errors.length) return bad(res, errors);
    let recipients;
    if (v.property_id) {
      if (!(await loadVisibleProperty(me(req), v.property_id))) return res.status(404).json({ error: 'Not found.' });
      recipients = (await pool.query(
        `SELECT DISTINCT t.user_id FROM leases l JOIN tenants t ON t.tenant_id = l.tenant_id JOIN units un ON un.unit_id = l.unit_id
         JOIN buildings b ON b.building_id = un.building_id WHERE b.property_id = $1 AND l.status = 'Active'`, [v.property_id])).rows;
    } else {
      const f = propertyFilter(me(req), 2);
      recipients = (await pool.query(
        `SELECT t.user_id FROM tenants t WHERE t.tenant_id = $1 AND EXISTS (
           SELECT 1 FROM leases l JOIN units un ON un.unit_id = l.unit_id JOIN buildings b ON b.building_id = un.building_id
           JOIN properties p ON p.property_id = b.property_id WHERE l.tenant_id = t.tenant_id AND l.status = 'Active' AND ${f.sql})`,
        [v.tenant_id, ...f.params])).rows;
      if (!recipients.length) return res.status(404).json({ error: 'Not found.' });
    }
    if (!recipients.length) return res.status(409).json({ error: 'There are no tenants with active leases to notify.' });
    const noticeId = await createNotice({ type: v.notice_type, title: v.title, body: v.body, recipientIds: recipients.map((x) => x.user_id), createdBy: me(req).id });
    await audit({ actorId: me(req).id, action: 'NOTICE_SENT', entityType: 'notice', entityId: noticeId, ip: req.ip, details: { recipients: recipients.length } });
    res.status(201).json({ data: { notice_id: noticeId, recipients: recipients.length } });
  } catch (e) { next(e); }
});

module.exports = router;
