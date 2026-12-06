// Tenant registration: public submit / status / resubmit, and administrator review. Mounted at /api
// Approval creates the user account AND the tenant profile in ONE transaction.
const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const pool = require('../db/pool');
const { audit } = require('../services/audit');
const { notifySafe } = require('../services/notify');
const { requireRole } = require('../middleware/auth');
const { validate, paging, toId } = require('../validators/common');

const router = express.Router();
const ADMIN = 'Administrator';
const STATUSES = ['Pending Approval', 'Needs Correction', 'Approved', 'Rejected'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[0-9+()\-\s]{7,30}$/;
const REF_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';        // no I, L, O, 0 or 1
const me = (req) => req.session.user;
const bad = (res, errors) => res.status(400).json({ error: 'Validation failed.', details: errors });
const httpErr = (status, msg) => Object.assign(new Error(msg), { status });
const MIN_AGE = 18;
const newReference = () => 'REG-' + Array.from({ length: 8 }, () => REF_ALPHABET[crypto.randomInt(REF_ALPHABET.length)]).join('');

async function withTx(fn) {
  const c = await pool.connect();
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
}

// Random temporary password that satisfies the password policy (same rules as the Administrator's Create user)
function generatePassword() {
  const sets = ['abcdefghjkmnpqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789', '!@#$%^&*-_=+'];
  const all = sets.join('');
  const chars = sets.map((s) => s[crypto.randomInt(s.length)]);
  while (chars.length < 16) chars.push(all[crypto.randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join('');
}

const submitLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, max: Number(process.env.REG_SUBMIT_MAX || 10), standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many registration attempts. Try again later.' },
});
const statusLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: Number(process.env.REG_STATUS_MAX || 30), standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many status checks. Try again later.' },
});

const personRules = {
  full_name: { type: 'text', max: 150, required: true, label: 'Full name' },
  phone: { type: 'text', max: 30, required: true, label: 'Phone number' },
  birth_date: { type: 'date', required: true, label: 'Date of birth' },
  address_prev: { type: 'text', max: 255, label: 'Previous address' },
  emergency_contact_name: { type: 'text', max: 150, label: 'Emergency contact name' },
  emergency_contact_phone: { type: 'text', max: 30, label: 'Emergency contact phone' },
};

// Age rule, calculated by the database so the server clock and calendar decide (never the browser).
// "latest" is the newest birth date that is already at least MIN_AGE years old today.
// Leap day: the database subtracts whole years; when that day does not exist (29 February) it uses 28 February,
// so someone born on 29 February counts as 18 from 1 March in years that have no 29 February.
async function ageRule() {
  const r = await pool.query('SELECT CURRENT_DATE::text AS today, (CURRENT_DATE - make_interval(years => $1::int))::date::text AS latest', [MIN_AGE]);
  return r.rows[0];
}

async function checkPerson(v, errors) {
  if (v.phone && !PHONE_RE.test(v.phone)) errors.push('Phone number may contain only digits, spaces, + ( ) and -.');
  if (v.emergency_contact_phone && !PHONE_RE.test(v.emergency_contact_phone)) errors.push('Emergency contact phone may contain only digits, spaces, + ( ) and -.');
  if (v.birth_date) {
    const { today, latest } = await ageRule();
    if (v.birth_date >= today) errors.push('Date of birth must be in the past.');
    else if (v.birth_date > latest) errors.push(`You must be at least ${MIN_AGE} years old to register.`);
  }
}

async function activeAdminIds() {
  const r = await pool.query(`SELECT u.user_id FROM users u JOIN roles r ON r.role_id = u.role_id WHERE r.name = 'Administrator' AND u.is_active`);
  return r.rows.map((x) => x.user_id);
}
async function notifyAdmins(reg, again) {
  await notifySafe({
    type: 'General',
    title: again ? 'Tenant registration resubmitted' : 'New tenant registration',
    body: `${reg.reference_no} is waiting for review in Registrations.`,
    recipientIds: await activeAdminIds(),
    dedupeKey: `reg-${again ? 'again' : 'new'}:${reg.registration_id}:${Date.now()}`,
  });
}

// ======================= PUBLIC =======================
// Lets the registration page show the rule using the SERVER's date. The server still checks every submission.
router.get('/registrations/requirements', async (req, res, next) => {
  try {
    const { today, latest } = await ageRule();
    res.json({ data: { minimum_age: MIN_AGE, today, latest_birth_date: latest } });
  } catch (e) { next(e); }
});

router.post('/registrations', submitLimiter, async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, { email: { type: 'text', max: 255, required: true, label: 'Email address' }, ...personRules });
    const email = v.email ? v.email.toLowerCase() : null;
    if (email && !EMAIL_RE.test(email)) errors.push('Email address is not valid.');
    await checkPerson(v, errors);
    if (errors.length) return bad(res, errors);

    const taken = await pool.query(
      `SELECT 1 FROM users WHERE lower(email) = $1
       UNION ALL SELECT 1 FROM tenant_registrations WHERE lower(email) = $1 AND status IN ('Pending Approval','Needs Correction') LIMIT 1`, [email]);
    const dupMsg = 'An account or an open registration already exists for that email. Check your registration status, or contact the administrator.';
    if (taken.rowCount) return res.status(409).json({ error: dupMsg });

    let row = null;
    for (let attempt = 0; attempt < 3 && !row; attempt++) {
      try {
        row = (await pool.query(
          `INSERT INTO tenant_registrations (reference_no, email, full_name, phone, birth_date, address_prev, emergency_contact_name, emergency_contact_phone)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING registration_id, reference_no, status, submitted_at`,
          [newReference(), email, v.full_name, v.phone, v.birth_date, v.address_prev, v.emergency_contact_name, v.emergency_contact_phone])).rows[0];
      } catch (e) {
        if (e.code === '23505' && e.constraint === 'ux_reg_open_email') return res.status(409).json({ error: dupMsg });
        if (e.code !== '23505') throw e;                       // a reference-number collision: try a new number
      }
    }
    if (!row) throw httpErr(500, 'Could not create a reference number. Try again.');
    await audit({ action: 'REGISTRATION_SUBMITTED', entityType: 'registration', entityId: row.registration_id, ip: req.ip, details: { reference_no: row.reference_no } });
    await notifyAdmins(row, false);
    res.status(201).json({ data: { reference_no: row.reference_no, status: row.status, submitted_at: row.submitted_at } });
  } catch (e) { next(e); }
});

// Reference number AND email must both match, so nobody can look up other people's registrations.
router.post('/registrations/status', statusLimiter, async (req, res, next) => {
  try {
    const ref = String((req.body || {}).reference_no || '').trim().toUpperCase().slice(0, 20);
    const email = String((req.body || {}).email || '').trim().toLowerCase().slice(0, 255);
    const r = await pool.query(
      `SELECT reference_no, status, submitted_at, reviewed_at, review_notes, full_name, phone, birth_date, address_prev,
              emergency_contact_name, emergency_contact_phone
       FROM tenant_registrations WHERE reference_no = $1 AND lower(email) = $2`, [ref, email]);
    if (!r.rows[0]) {
      await audit({ action: 'REGISTRATION_STATUS_NOT_FOUND', outcome: 'FAILURE', ip: req.ip });
      return res.status(404).json({ error: 'No registration matches that reference number and email.' });
    }
    const x = r.rows[0];
    const out = { reference_no: x.reference_no, status: x.status, submitted_at: x.submitted_at, reviewed_at: x.reviewed_at,
                  review_notes: ['Needs Correction', 'Rejected', 'Approved'].includes(x.status) ? x.review_notes : null };
    if (x.status === 'Needs Correction') {
      Object.assign(out, { full_name: x.full_name, phone: x.phone, birth_date: x.birth_date, address_prev: x.address_prev,
                           emergency_contact_name: x.emergency_contact_name, emergency_contact_phone: x.emergency_contact_phone });
    }
    res.json({ data: out });
  } catch (e) { next(e); }
});

router.post('/registrations/resubmit', submitLimiter, async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, personRules);
    await checkPerson(v, errors);
    if (errors.length) return bad(res, errors);
    const ref = String((req.body || {}).reference_no || '').trim().toUpperCase().slice(0, 20);
    const email = String((req.body || {}).email || '').trim().toLowerCase().slice(0, 255);
    const r = await pool.query(
      `UPDATE tenant_registrations SET full_name=$3, phone=$4, birth_date=$5, address_prev=$6, emergency_contact_name=$7,
              emergency_contact_phone=$8, status='Pending Approval', updated_at=now()
       WHERE reference_no = $1 AND lower(email) = $2 AND status = 'Needs Correction'
       RETURNING registration_id, reference_no, status`,
      [ref, email, v.full_name, v.phone, v.birth_date, v.address_prev, v.emergency_contact_name, v.emergency_contact_phone]);
    if (!r.rows[0]) {
      const found = await pool.query('SELECT 1 FROM tenant_registrations WHERE reference_no = $1 AND lower(email) = $2', [ref, email]);
      if (!found.rowCount) return res.status(404).json({ error: 'No registration matches that reference number and email.' });
      return res.status(409).json({ error: 'This registration is not waiting for corrections.' });
    }
    await audit({ action: 'REGISTRATION_RESUBMITTED', entityType: 'registration', entityId: r.rows[0].registration_id, ip: req.ip, details: { reference_no: ref } });
    await notifyAdmins(r.rows[0], true);
    res.json({ data: { reference_no: r.rows[0].reference_no, status: r.rows[0].status } });
  } catch (e) { next(e); }
});

// ======================= ADMINISTRATOR =======================
router.param('id', (req, res, next, val) => {
  const n = toId(val);
  if (!n) return res.status(400).json({ error: 'Invalid id.' });
  req.recordId = n;
  next();
});

router.get('/admin/registrations', requireRole(ADMIN), async (req, res, next) => {
  try {
    const { page, limit, offset } = paging(req.query);
    const params = [], where = ['TRUE'];
    if (req.query.status) {
      if (!STATUSES.includes(req.query.status)) return bad(res, ['Unknown status.']);
      params.push(req.query.status); where.push(`r.status = $${params.length}`);
    }
    if (req.query.search) {
      params.push('%' + String(req.query.search).slice(0, 100) + '%');
      where.push(`(r.full_name ILIKE $${params.length} OR r.email ILIKE $${params.length} OR r.reference_no ILIKE $${params.length})`);
    }
    const pending = (await pool.query(`SELECT COUNT(*)::int AS n FROM tenant_registrations WHERE status = 'Pending Approval'`)).rows[0].n;
    params.push(limit, offset);
    const { rows } = await pool.query(
      `SELECT r.registration_id, r.reference_no, r.full_name, r.email, r.phone, r.status, r.submitted_at, r.reviewed_at, COUNT(*) OVER()::int AS total
       FROM tenant_registrations r WHERE ${where.join(' AND ')}
       ORDER BY (r.status = 'Pending Approval') DESC, r.submitted_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    res.json({ data: rows.map(({ total, ...r }) => r), page, limit, total: rows[0] ? rows[0].total : 0, pending });
  } catch (e) { next(e); }
});

router.get('/admin/registrations/:id', requireRole(ADMIN), async (req, res, next) => {
  try {
    const r = await pool.query(
      `SELECT r.registration_id, r.reference_no, r.email, r.full_name, r.phone, r.birth_date, r.address_prev, r.emergency_contact_name,
              r.emergency_contact_phone, r.status, r.reviewed_at, r.review_notes, r.user_id, r.submitted_at, r.updated_at, rv.full_name AS reviewed_by_name
       FROM tenant_registrations r LEFT JOIN users rv ON rv.user_id = r.reviewed_by WHERE r.registration_id = $1`, [req.recordId]);
    if (!r.rows[0]) return res.status(404).json({ error: 'Not found.' });
    res.json({ data: r.rows[0] });
  } catch (e) { next(e); }
});

const notesRule = (required) => ({ notes: { type: 'text', max: 1000, required, label: 'Notes' } });

router.post('/admin/registrations/:id/approve', requireRole(ADMIN), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, notesRule(false));
    if (errors.length) return bad(res, errors);
    const temp = generatePassword();
    const hash = await bcrypt.hash(temp, 12);
    const out = await withTx(async (c) => {
      const reg = (await c.query('SELECT * FROM tenant_registrations WHERE registration_id = $1 FOR UPDATE', [req.recordId])).rows[0];
      if (!reg) throw httpErr(404, 'Not found.');
      if (reg.status !== 'Pending Approval') throw httpErr(409, 'Only registrations that are waiting for approval can be approved.');
      if ((await c.query('SELECT 1 FROM users WHERE lower(email) = lower($1)', [reg.email])).rowCount) throw httpErr(409, 'An account with this email already exists.');
      const u = await c.query(
        `INSERT INTO users (email, password_hash, full_name, phone, role_id, must_change_password, created_by)
         SELECT $1, $2, $3, $4, role_id, TRUE, $5 FROM roles WHERE name = 'Tenant' RETURNING user_id`,
        [reg.email.toLowerCase(), hash, reg.full_name, reg.phone, me(req).id]);
      await c.query(
        `INSERT INTO tenants (user_id, birth_date, address_prev, emergency_contact_name, emergency_contact_phone) VALUES ($1,$2,$3,$4,$5)`,
        [u.rows[0].user_id, reg.birth_date, reg.address_prev, reg.emergency_contact_name, reg.emergency_contact_phone]);
      await c.query(
        `UPDATE tenant_registrations SET status='Approved', reviewed_by=$1, reviewed_at=now(), review_notes=$2, user_id=$3, updated_at=now() WHERE registration_id=$4`,
        [me(req).id, v.notes, u.rows[0].user_id, req.recordId]);
      return { user_id: u.rows[0].user_id, email: reg.email.toLowerCase() };
    });
    await audit({ actorId: me(req).id, action: 'REGISTRATION_APPROVED', entityType: 'registration', entityId: req.recordId, ip: req.ip, details: { user_id: out.user_id } });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ data: out, temporaryPassword: temp });          // shown once, never stored in readable form
  } catch (e) { next(e); }
});

function reviewAction(newStatus, auditAction) {
  return async (req, res, next) => {
    try {
      const { values: v, errors } = validate(req.body, notesRule(true));
      if (errors.length) return bad(res, errors);
      const r = await pool.query(
        `UPDATE tenant_registrations SET status=$1, reviewed_by=$2, reviewed_at=now(), review_notes=$3, updated_at=now()
         WHERE registration_id=$4 AND status='Pending Approval' RETURNING registration_id`, [newStatus, me(req).id, v.notes, req.recordId]);
      if (!r.rowCount) {
        const exists = await pool.query('SELECT 1 FROM tenant_registrations WHERE registration_id = $1', [req.recordId]);
        return exists.rowCount ? res.status(409).json({ error: 'Only registrations that are waiting for approval can be reviewed.' }) : res.status(404).json({ error: 'Not found.' });
      }
      await audit({ actorId: me(req).id, action: auditAction, entityType: 'registration', entityId: req.recordId, ip: req.ip });
      res.json({ ok: true });
    } catch (e) { next(e); }
  };
}
router.post('/admin/registrations/:id/reject', requireRole(ADMIN), reviewAction('Rejected', 'REGISTRATION_REJECTED'));
router.post('/admin/registrations/:id/request-correction', requireRole(ADMIN), reviewAction('Needs Correction', 'REGISTRATION_CORRECTION_REQUESTED'));

module.exports = router;
