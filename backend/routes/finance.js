const express = require('express');
const pool = require('../db/pool');
const { audit } = require('../services/audit');
const { requireRole } = require('../middleware/auth');
const { propertyFilter } = require('../services/access');
const { leaseVisibility } = require('../services/leasingAccess');
const { validate, paging, toId } = require('../validators/common');

const router = express.Router();
const ACCT = 'Accountant';
const BILL_READERS = ['Tenant', 'Accountant', 'Property Manager'];
const BILL_STATUSES = ['Unpaid', 'Partially Paid', 'Paid', 'Overdue', 'Voided'];
const UTILITY_TYPES = ['Electricity', 'Water', 'Internet', 'Gas', 'Other'];
const METHODS = ['Cash', 'Bank Transfer', 'Check', 'Other'];

router.param('id', (req, res, next, val) => {
  const n = toId(val);
  if (!n) return res.status(400).json({ error: 'Invalid id.' });
  req.recordId = n;
  next();
});

const me = (req) => req.session.user;
const httpErr = (status, msg) => Object.assign(new Error(msg), { status });
const bad = (res, errors) => res.status(400).json({ error: 'Validation failed.', details: errors });
const notFound = (res) => res.status(404).json({ error: 'Not found.' });
const dbToday = async () => (await pool.query('SELECT CURRENT_DATE::text AS d')).rows[0].d;
async function withTx(fn) {
  const c = await pool.connect();
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
}
const toCents = (s) => { const [a, b = ''] = String(s).split('.'); return Number(a) * 100 + Number((b + '00').slice(0, 2)); };
const fromCents = (n) => `${Math.floor(n / 100)}.${String(n % 100).padStart(2, '0')}`;

const joinsFor = (alias) => `
  JOIN leases l ON l.lease_id = ${alias}.lease_id
  JOIN tenants t ON t.tenant_id = l.tenant_id
  JOIN users tu ON tu.user_id = t.user_id
  JOIN units un ON un.unit_id = l.unit_id
  JOIN buildings b ON b.building_id = un.building_id
  JOIN properties p ON p.property_id = b.property_id`;

function addSearch(req, params, where) {
  if (!req.query.search) return;
  params.push('%' + String(req.query.search).slice(0, 100) + '%');
  const n = params.length;
  where.push(`(tu.full_name ILIKE $${n} OR un.unit_number ILIKE $${n} OR p.name ILIKE $${n})`);
}

async function loadLease(user, id) {
  const v = leaseVisibility(user, 2);
  const r = await pool.query(
    `SELECT l.lease_id, l.status, l.start_date, l.end_date, l.monthly_rent, l.rent_due_day, l.approved_at, p.property_id
     FROM leases l JOIN tenants t ON t.tenant_id = l.tenant_id JOIN units un ON un.unit_id = l.unit_id
     JOIN buildings b ON b.building_id = un.building_id JOIN properties p ON p.property_id = b.property_id
     WHERE l.lease_id = $1 AND ${v.sql}`, [id, ...v.params]);
  return r.rows[0] || null;
}

// ===================== BILL KINDS =====================
const KINDS = {
  rent: {
    select: `SELECT bal.rent_bill_id AS bill_id, 'Rent' AS bill_type, bal.lease_id, rb.period_start, rb.period_end,
                    bal.due_date, bal.amount, bal.paid, bal.outstanding, bal.status,
                    tu.full_name AS tenant_name, un.unit_number, b.name AS building, p.property_id, p.name AS property
             FROM v_rent_bill_balances bal JOIN rent_bills rb ON rb.rent_bill_id = bal.rent_bill_id ${joinsFor('bal')}`,
    idCol: 'bal.rent_bill_id', order: 'bal.due_date, bal.rent_bill_id', table: 'rent_bills', pk: 'rent_bill_id', label: 'RENT_BILL',
  },
  utility: {
    select: `SELECT bal.utility_bill_id AS bill_id, 'Utility' AS bill_type, bal.utility_type, bal.lease_id, ub.period_start, ub.period_end,
                    bal.due_date, bal.amount, bal.paid, bal.outstanding, bal.status,
                    tu.full_name AS tenant_name, un.unit_number, b.name AS building, p.property_id, p.name AS property
             FROM v_utility_bill_balances bal JOIN utility_bills ub ON ub.utility_bill_id = bal.utility_bill_id ${joinsFor('bal')}`,
    idCol: 'bal.utility_bill_id', order: 'bal.due_date, bal.utility_bill_id', table: 'utility_bills', pk: 'utility_bill_id', label: 'UTILITY_BILL',
  },
};

async function findBill(kind, user, id) {
  const v = leaseVisibility(user, 2);
  const r = await pool.query(`${kind.select} WHERE ${kind.idCol} = $1 AND ${v.sql}`, [id, ...v.params]);
  return r.rows[0] || null;
}

function listHandler(kind) {
  return async (req, res, next) => {
    try {
      const { page, limit, offset } = paging(req.query);
      const vis = leaseVisibility(me(req), 1);
      const params = [...vis.params];
      const where = [vis.sql];
      if (req.query.status) {
        if (!BILL_STATUSES.includes(req.query.status)) return bad(res, ['Unknown status.']);
        params.push(req.query.status); where.push(`bal.status = $${params.length}`);
      }
      if (req.query.leaseId) {
        const id = toId(req.query.leaseId); if (!id) return bad(res, ['Invalid leaseId.']);
        params.push(id); where.push(`bal.lease_id = $${params.length}`);
      }
      if (req.query.propertyId) {
        const id = toId(req.query.propertyId); if (!id) return bad(res, ['Invalid propertyId.']);
        params.push(id); where.push(`p.property_id = $${params.length}`);
      }
      addSearch(req, params, where);
      params.push(limit, offset);
      const { rows } = await pool.query(
        `${kind.select.replace('SELECT ', 'SELECT COUNT(*) OVER()::int AS total, ')}
         WHERE ${where.join(' AND ')} ORDER BY ${kind.order} LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
      res.json({ data: rows.map(({ total, ...r }) => r), page, limit, total: rows[0] ? rows[0].total : 0 });
    } catch (e) { next(e); }
  };
}
function getHandler(kind) {
  return async (req, res, next) => {
    try {
      const b = await findBill(kind, me(req), req.recordId);
      if (!b) return notFound(res);
      res.json({ data: b });
    } catch (e) { next(e); }
  };
}
function voidHandler(kind) {
  return async (req, res, next) => {
    try {
      const bill = await findBill(kind, me(req), req.recordId);
      if (!bill) return notFound(res);
      if (bill.status === 'Voided') return res.status(409).json({ error: 'This bill is already voided.' });
      const alloc = await pool.query(`SELECT 1 FROM payment_allocations WHERE ${kind.pk} = $1 LIMIT 1`, [req.recordId]);
      if (alloc.rowCount) return res.status(409).json({ error: 'This bill has payments recorded against it and cannot be voided.' });
      await pool.query(`UPDATE ${kind.table} SET voided_at = now() WHERE ${kind.pk} = $1 AND voided_at IS NULL`, [req.recordId]);
      await audit({ actorId: me(req).id, action: kind.label + '_VOIDED', entityType: kind.table, entityId: req.recordId, ip: req.ip });
      res.json({ ok: true });
    } catch (e) { next(e); }
  };
}

router.get('/rent-bills', requireRole(...BILL_READERS), listHandler(KINDS.rent));
router.get('/utility-bills', requireRole(...BILL_READERS), listHandler(KINDS.utility));

// Generate one bill per Active lease for a month (idempotent). Rent is not prorated.
router.post('/rent-bills/generate', requireRole(ACCT), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, { month: { type: 'text', max: 7, required: true, label: 'Month' } });
    if (v.month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(v.month)) errors.push('Month must look like 2026-10.');
    if (errors.length) return bad(res, errors);
    const f = propertyFilter(me(req), 3);
    const r = await pool.query(
      `INSERT INTO rent_bills (lease_id, period_start, period_end, due_date, amount, created_by)
       SELECT l.lease_id, $1::date, pe.d, $1::date + (l.rent_due_day - 1), l.monthly_rent, $2::bigint
       FROM leases l
       JOIN units un ON un.unit_id = l.unit_id JOIN buildings b ON b.building_id = un.building_id
       JOIN properties p ON p.property_id = b.property_id
       CROSS JOIN LATERAL (SELECT (date_trunc('month', $1::date) + interval '1 month' - interval '1 day')::date AS d) pe
       WHERE l.status = 'Active' AND l.start_date <= pe.d AND l.end_date >= $1::date AND ${f.sql}
         AND NOT EXISTS (SELECT 1 FROM rent_bills r2 WHERE r2.lease_id = l.lease_id AND r2.voided_at IS NULL
                         AND daterange(r2.period_start, r2.period_end, '[]') && daterange($1::date, pe.d, '[]'))
       ON CONFLICT (lease_id, period_start) DO NOTHING RETURNING rent_bill_id`,
      [v.month + '-01', me(req).id, ...f.params]);
    await audit({ actorId: me(req).id, action: 'RENT_BILLS_GENERATED', ip: req.ip, details: { month: v.month, created: r.rowCount } });
    res.json({ created: r.rowCount, month: v.month });
  } catch (e) { next(e); }
});

router.post('/rent-bills', requireRole(ACCT), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, {
      lease_id: { type: 'id', required: true, label: 'Lease' },
      period_start: { type: 'date', required: true, label: 'Period start' },
      period_end: { type: 'date', required: true, label: 'Period end' },
      due_date: { type: 'date', required: true, label: 'Due date' },
      amount: { type: 'money', label: 'Amount' },
    });
    if (v.period_start && v.period_end && v.period_end < v.period_start) errors.push('Period end cannot be before period start.');
    if (v.period_start && v.due_date && v.due_date < v.period_start) errors.push('Due date cannot be before the period start.');
    if (v.amount && toCents(v.amount) <= 0) errors.push('Amount must be greater than zero.');
    if (errors.length) return bad(res, errors);
    const lease = await loadLease(me(req), v.lease_id);
    if (!lease) return res.status(404).json({ error: 'Lease not found.' });
    if (lease.status !== 'Active') return res.status(409).json({ error: 'Rent bills can only be created for active leases.' });
    if (v.period_start < lease.start_date || v.period_start > lease.end_date) return bad(res, ['The billing period must start within the lease term.']);
    const clash = await pool.query(
      `SELECT 1 FROM rent_bills WHERE lease_id = $1 AND voided_at IS NULL
         AND daterange(period_start, period_end, '[]') && daterange($2::date, $3::date, '[]') LIMIT 1`,
      [v.lease_id, v.period_start, v.period_end]);
    if (clash.rowCount) return res.status(409).json({ error: 'A rent bill already covers part of that period.' });
    const r = await pool.query(
      `INSERT INTO rent_bills (lease_id, period_start, period_end, due_date, amount, created_by)
       VALUES ($1,$2,$3,$4,COALESCE($5::numeric,$6::numeric),$7) RETURNING rent_bill_id`,
      [v.lease_id, v.period_start, v.period_end, v.due_date, v.amount, lease.monthly_rent, me(req).id]);
    await audit({ actorId: me(req).id, action: 'RENT_BILL_CREATED', entityType: 'rent_bills', entityId: r.rows[0].rent_bill_id, ip: req.ip });
    res.status(201).json({ data: { bill_id: r.rows[0].rent_bill_id } });
  } catch (e) { next(e); }
});
router.get('/rent-bills/:id', requireRole(...BILL_READERS), getHandler(KINDS.rent));
router.post('/rent-bills/:id/void', requireRole(ACCT), voidHandler(KINDS.rent));

router.post('/utility-bills', requireRole(ACCT), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, {
      lease_id: { type: 'id', required: true, label: 'Lease' },
      utility_type: { type: 'enum', values: UTILITY_TYPES, required: true, label: 'Utility type' },
      period_start: { type: 'date', required: true, label: 'Period start' },
      period_end: { type: 'date', required: true, label: 'Period end' },
      due_date: { type: 'date', required: true, label: 'Due date' },
      amount: { type: 'money', required: true, label: 'Amount' },
    });
    if (v.period_start && v.period_end && v.period_end < v.period_start) errors.push('Period end cannot be before period start.');
    if (v.period_start && v.due_date && v.due_date < v.period_start) errors.push('Due date cannot be before the period start.');
    if (v.amount && toCents(v.amount) <= 0) errors.push('Amount must be greater than zero.');
    if (errors.length) return bad(res, errors);
    const lease = await loadLease(me(req), v.lease_id);
    if (!lease) return res.status(404).json({ error: 'Lease not found.' });
    if (!lease.approved_at) return res.status(409).json({ error: 'Utility bills can only be created for approved leases.' });
    const clash = await pool.query(
      `SELECT 1 FROM utility_bills WHERE lease_id = $1 AND utility_type = $2 AND voided_at IS NULL
         AND daterange(period_start, period_end, '[]') && daterange($3::date, $4::date, '[]') LIMIT 1`,
      [v.lease_id, v.utility_type, v.period_start, v.period_end]);
    if (clash.rowCount) return res.status(409).json({ error: 'A bill for this utility already covers part of that period.' });
    const r = await pool.query(
      `INSERT INTO utility_bills (lease_id, utility_type, period_start, period_end, due_date, amount, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING utility_bill_id`,
      [v.lease_id, v.utility_type, v.period_start, v.period_end, v.due_date, v.amount, me(req).id]);
    await audit({ actorId: me(req).id, action: 'UTILITY_BILL_CREATED', entityType: 'utility_bills', entityId: r.rows[0].utility_bill_id, ip: req.ip });
    res.status(201).json({ data: { bill_id: r.rows[0].utility_bill_id } });
  } catch (e) { next(e); }
});
router.get('/utility-bills/:id', requireRole(...BILL_READERS), getHandler(KINDS.utility));
router.post('/utility-bills/:id/void', requireRole(ACCT), voidHandler(KINDS.utility));

// ===================== PAYMENTS =====================
function paymentSelect(role) {
  // Tenants may see why THEIR payment was reversed; who recorded it stays internal to accounting.
  const extra = role === ACCT ? ', ru.full_name AS recorded_by_name' : '';
  const join = role === ACCT ? 'JOIN users ru ON ru.user_id = pay.recorded_by' : '';
  return `SELECT pay.payment_id, pay.lease_id, pay.amount, pay.method, pay.reference_no, pay.paid_on, pay.recorded_at,
                 pay.reversed_at, pay.reversal_reason, tu.full_name AS tenant_name, un.unit_number, p.name AS property, p.property_id${extra}
          FROM payments pay ${joinsFor('pay')} ${join}`;
}

// Record a payment and allocate it to bills.
router.post('/payments', requireRole(ACCT), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, {
      lease_id: { type: 'id', required: true, label: 'Lease' },
      amount: { type: 'money', required: true, label: 'Amount' },
      method: { type: 'enum', values: METHODS, required: true, label: 'Method' },
      reference_no: { type: 'text', max: 60, label: 'Reference number' },
      paid_on: { type: 'date', required: true, label: 'Payment date' },
    });
    const allocs = [];
    const raw = Array.isArray(req.body.allocations) ? req.body.allocations : null;
    if (!raw || raw.length < 1 || raw.length > 20) errors.push('Provide between 1 and 20 allocations.');
    else raw.forEach((a, i) => {
      const r = validate(a, {
        rent_bill_id: { type: 'id', label: `Allocation ${i + 1} rent bill` },
        utility_bill_id: { type: 'id', label: `Allocation ${i + 1} utility bill` },
        amount: { type: 'money', required: true, label: `Allocation ${i + 1} amount` },
      });
      errors.push(...r.errors);
      if (!!r.values.rent_bill_id === !!r.values.utility_bill_id) errors.push(`Allocation ${i + 1} must name exactly one bill.`);
      if (r.values.amount && toCents(r.values.amount) <= 0) errors.push(`Allocation ${i + 1} amount must be greater than zero.`);
      allocs.push(r.values);
    });
    if (v.amount && toCents(v.amount) <= 0) errors.push('Amount must be greater than zero.');
    if (v.paid_on && v.paid_on > await dbToday()) errors.push('Payment date cannot be in the future.');
    if (!errors.length && allocs.reduce((s, a) => s + toCents(a.amount), 0) !== toCents(v.amount)) {
      errors.push('Allocations must add up exactly to the payment amount.');
    }
    if (errors.length) return bad(res, errors);

    const lease = await loadLease(me(req), v.lease_id);
    if (!lease) return res.status(404).json({ error: 'Lease not found.' });
    if (!lease.approved_at) return res.status(409).json({ error: 'Payments can only be recorded for approved leases.' });

    const paymentId = await withTx(async (c) => {
      const pay = await c.query(
        `INSERT INTO payments (lease_id, amount, method, reference_no, paid_on, recorded_by)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING payment_id`,
        [v.lease_id, v.amount, v.method, v.reference_no, v.paid_on, me(req).id]);
      for (const a of allocs) {
        const isRent = !!a.rent_bill_id;
        const k = isRent ? KINDS.rent : KINDS.utility;
        const bill = (await c.query(`SELECT lease_id, voided_at FROM ${k.table} WHERE ${k.pk} = $1`, [isRent ? a.rent_bill_id : a.utility_bill_id])).rows[0];
        if (!bill || String(bill.lease_id) !== String(v.lease_id)) throw httpErr(400, 'A bill in the allocations does not belong to this lease.');
        if (bill.voided_at) throw httpErr(400, 'A bill in the allocations has been voided.');
        await c.query(
          `INSERT INTO payment_allocations (payment_id, rent_bill_id, utility_bill_id, amount) VALUES ($1,$2,$3,$4)`,
          [pay.rows[0].payment_id, a.rent_bill_id, a.utility_bill_id, a.amount]);   // DB trigger blocks overpayment
      }
      return pay.rows[0].payment_id;
    });
    await audit({ actorId: me(req).id, action: 'PAYMENT_RECORDED', entityType: 'payments', entityId: paymentId, ip: req.ip,
                  details: { amount: v.amount, method: v.method } });
    res.status(201).json({ data: { payment_id: paymentId } });
  } catch (e) { next(e); }
});

router.get('/payments', requireRole('Tenant', ACCT), async (req, res, next) => {
  try {
    const { page, limit, offset } = paging(req.query);
    const vis = leaseVisibility(me(req), 1);
    const params = [...vis.params];
    const where = [vis.sql];
    const q = validate(req.query, { from: { type: 'date' }, to: { type: 'date' } });
    if (q.errors.length) return bad(res, q.errors);
    if (q.values.from) { params.push(q.values.from); where.push(`pay.paid_on >= $${params.length}`); }
    if (q.values.to) { params.push(q.values.to); where.push(`pay.paid_on <= $${params.length}`); }
    if (req.query.leaseId) {
      const id = toId(req.query.leaseId); if (!id) return bad(res, ['Invalid leaseId.']);
      params.push(id); where.push(`pay.lease_id = $${params.length}`);
    }
    addSearch(req, params, where);
    params.push(limit, offset);
    const { rows } = await pool.query(
      `${paymentSelect(me(req).role).replace('SELECT ', 'SELECT COUNT(*) OVER()::int AS total, ')}
       WHERE ${where.join(' AND ')} ORDER BY pay.paid_on DESC, pay.payment_id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    res.json({ data: rows.map(({ total, ...r }) => r), page, limit, total: rows[0] ? rows[0].total : 0 });
  } catch (e) { next(e); }
});

router.get('/payments/:id', requireRole('Tenant', ACCT), async (req, res, next) => {
  try {
    const vis = leaseVisibility(me(req), 2);
    const r = await pool.query(`${paymentSelect(me(req).role)} WHERE pay.payment_id = $1 AND ${vis.sql}`, [req.recordId, ...vis.params]);
    if (!r.rows[0]) return notFound(res);
    const a = await pool.query(
      `SELECT allocation_id, rent_bill_id, utility_bill_id, amount FROM payment_allocations WHERE payment_id = $1 ORDER BY allocation_id`, [req.recordId]);
    res.json({ data: { ...r.rows[0], allocations: a.rows } });
  } catch (e) { next(e); }
});

router.post('/payments/:id/reverse', requireRole(ACCT), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, { reason: { type: 'text', max: 500, required: true, label: 'Reason' } });
    if (errors.length) return bad(res, errors);
    const vis = leaseVisibility(me(req), 2);
    const r = await pool.query(
      `SELECT pay.reversed_at FROM payments pay ${joinsFor('pay')} WHERE pay.payment_id = $1 AND ${vis.sql}`, [req.recordId, ...vis.params]);
    if (!r.rows[0]) return notFound(res);
    if (r.rows[0].reversed_at) return res.status(409).json({ error: 'This payment is already reversed.' });
    await pool.query('UPDATE payments SET reversed_at = now(), reversal_reason = $1 WHERE payment_id = $2 AND reversed_at IS NULL', [v.reason, req.recordId]);
    await audit({ actorId: me(req).id, action: 'PAYMENT_REVERSED', entityType: 'payments', entityId: req.recordId, ip: req.ip, details: { reason: v.reason } });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// ===================== SECURITY DEPOSITS (migration 016) =====================
// The lease states the deposit; deposit_transactions records what was received, refunded, kept or carried over.
// The database checks the totals (never more received than the deposit, never more returned than is held).
const DEPOSIT_KINDS = ['Received', 'Refunded', 'Kept', 'Carried over'];
const DEPOSIT_STATUSES = ['Not received', 'Partially received', 'Held', 'Partly returned', 'Settled', 'No deposit'];
const depositSelect = `
  SELECT db.lease_id, db.required, db.received, db.carried_in, db.refunded, db.kept, db.carried_out, db.held, db.due, db.status,
         l.status AS lease_status, l.start_date, l.end_date, l.renewal_of,
         tu.full_name AS tenant_name, un.unit_number, p.property_id, p.name AS property,
         (SELECT rn.lease_id FROM leases rn WHERE rn.renewal_of = l.lease_id AND rn.approved_at IS NOT NULL AND rn.status <> 'Cancelled' LIMIT 1) AS renewal_lease_id
  FROM v_deposit_balances db ${joinsFor('db')}`;

async function findDeposit(user, leaseId) {
  const v = leaseVisibility(user, 2);
  const r = await pool.query(`${depositSelect} WHERE db.lease_id = $1 AND ${v.sql}`, [leaseId, ...v.params]);
  return r.rows[0] || null;
}

router.get('/deposits', requireRole(...BILL_READERS), async (req, res, next) => {
  try {
    const { page, limit, offset } = paging(req.query);
    const vis = leaseVisibility(me(req), 1);
    const params = [...vis.params];
    const where = [vis.sql];
    if (req.query.status) {
      if (!DEPOSIT_STATUSES.includes(req.query.status)) return bad(res, ['Unknown status.']);
      params.push(req.query.status); where.push(`db.status = $${params.length}`);
    }
    if (req.query.leaseId) {
      const id = toId(req.query.leaseId); if (!id) return bad(res, ['Invalid leaseId.']);
      params.push(id); where.push(`db.lease_id = $${params.length}`);
    }
    addSearch(req, params, where);
    params.push(limit, offset);
    const { rows } = await pool.query(
      `${depositSelect.replace('SELECT ', 'SELECT COUNT(*) OVER()::int AS total, ')}
       WHERE ${where.join(' AND ')} ORDER BY l.start_date DESC, db.lease_id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    res.json({ data: rows.map(({ total, ...r }) => r), page, limit, total: rows[0] ? rows[0].total : 0 });
  } catch (e) { next(e); }
});

// One lease's deposit and every record of it (also a deposit carried over from the lease it renews).
router.get('/deposits/:id', requireRole(...BILL_READERS), async (req, res, next) => {
  try {
    const d = await findDeposit(me(req), req.recordId);
    if (!d) return notFound(res);
    const acct = me(req).role === ACCT;   // who recorded it stays internal to accounting, as with payments
    const t = await pool.query(
      `SELECT d.txn_id, d.lease_id, d.kind, d.amount, d.method, d.reference_no, d.txn_date, d.reason, d.to_lease_id,
              d.recorded_at, d.reversed_at, d.reversal_reason${acct ? ', u.full_name AS recorded_by_name' : ''},
              (d.to_lease_id = $1) AS incoming
       FROM deposit_transactions d JOIN users u ON u.user_id = d.recorded_by
       WHERE d.lease_id = $1 OR d.to_lease_id = $1 ORDER BY d.txn_date, d.txn_id`, [req.recordId]);
    res.json({ data: { ...d, transactions: t.rows } });
  } catch (e) { next(e); }
});

router.post('/deposits/:id/transactions', requireRole(ACCT), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, {
      kind: { type: 'enum', values: DEPOSIT_KINDS, required: true, label: 'Type' },
      amount: { type: 'money', required: true, label: 'Amount' },
      method: { type: 'enum', values: METHODS, label: 'Method' },
      reference_no: { type: 'text', max: 60, label: 'Reference number' },
      txn_date: { type: 'date', required: true, label: 'Date' },
      reason: { type: 'text', max: 1000, label: 'Reason' },
    });
    const cash = v.kind === 'Received' || v.kind === 'Refunded';
    if (cash && !v.method) errors.push('Method is required.');
    if (v.kind === 'Kept' && !v.reason) errors.push('Reason is required when part of the deposit is kept.');
    if (v.amount && toCents(v.amount) <= 0) errors.push('Amount must be greater than zero.');
    if (v.txn_date && v.txn_date > await dbToday()) errors.push('Date cannot be in the future.');
    if (errors.length) return bad(res, errors);

    const d = await findDeposit(me(req), req.recordId);
    if (!d) return res.status(404).json({ error: 'Lease not found.' });
    if ((v.kind === 'Refunded' || v.kind === 'Kept') && !['Expired', 'Terminated'].includes(d.lease_status)) {
      return res.status(409).json({ error: 'A deposit is refunded or kept only after the lease has ended or been terminated.' });
    }
    if (v.kind === 'Carried over' && !d.renewal_lease_id) {
      return res.status(409).json({ error: 'This lease has no approved renewal to carry the deposit over to.' });
    }
    const r = await pool.query(
      `INSERT INTO deposit_transactions (lease_id, kind, amount, method, reference_no, txn_date, reason, to_lease_id, recorded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING txn_id`,
      [req.recordId, v.kind, v.amount, cash ? v.method : null, cash ? v.reference_no : null, v.txn_date, v.reason,
       v.kind === 'Carried over' ? d.renewal_lease_id : null, me(req).id]);   // DB trigger checks the totals
    await audit({ actorId: me(req).id, action: 'DEPOSIT_' + v.kind.toUpperCase().replace(' ', '_'), entityType: 'deposit_transactions',
                  entityId: r.rows[0].txn_id, ip: req.ip, details: { lease_id: req.recordId, amount: v.amount } });
    res.status(201).json({ data: { txn_id: r.rows[0].txn_id } });
  } catch (e) { next(e); }
});

router.post('/deposit-transactions/:id/reverse', requireRole(ACCT), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, { reason: { type: 'text', max: 500, required: true, label: 'Reason' } });
    if (errors.length) return bad(res, errors);
    const vis = leaseVisibility(me(req), 2);
    const r = await pool.query(
      `SELECT d.reversed_at FROM deposit_transactions d ${joinsFor('d')} WHERE d.txn_id = $1 AND ${vis.sql}`, [req.recordId, ...vis.params]);
    if (!r.rows[0]) return notFound(res);
    if (r.rows[0].reversed_at) return res.status(409).json({ error: 'This deposit record is already reversed.' });
    await pool.query('UPDATE deposit_transactions SET reversed_at = now(), reversal_reason = $1 WHERE txn_id = $2 AND reversed_at IS NULL', [v.reason, req.recordId]);
    await audit({ actorId: me(req).id, action: 'DEPOSIT_REVERSED', entityType: 'deposit_transactions', entityId: req.recordId, ip: req.ip, details: { reason: v.reason } });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// ===================== REPORTS =====================
function csvCell(val) {
  let s = val === null || val === undefined ? '' : String(val);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;                 // block spreadsheet formula injection
  if (/[",\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

router.get('/reports/payments', requireRole(ACCT), async (req, res, next) => {
  try {
    const q = validate(req.query, { from: { type: 'date' }, to: { type: 'date' } });
    if (q.errors.length) return bad(res, q.errors);
    const f = propertyFilter(me(req), 1);
    const params = [...f.params];
    // The same filters apply to payments (pay) and to deposit records (d); both use the joinsFor aliases.
    const fromIdx = q.values.from ? params.push(q.values.from) : 0;
    const toIdx = q.values.to ? params.push(q.values.to) : 0;
    const filters = (alias, dateCol) => {
      const w = [f.sql];
      if (fromIdx) w.push(`${alias}.${dateCol} >= $${fromIdx}`);
      if (toIdx) w.push(`${alias}.${dateCol} <= $${toIdx}`);
      if (req.query.includeReversed !== 'true') w.push(`${alias}.reversed_at IS NULL`);
      return w.join(' AND ');
    };
    const csv = req.query.format === 'csv';
    const { page, limit, offset } = paging(req.query);
    // CHANGED (016): security deposit records are listed with payments; "type" tells them apart.
    // Refunded amounts are money paid out; Kept and Carried over move no cash.
    const base = `FROM (
        SELECT 'Payment'::text AS type, pay.payment_id, NULL::bigint AS deposit_txn_id, pay.paid_on, p.name AS property, un.unit_number,
               tu.full_name AS tenant_name, pay.amount, pay.method, pay.reference_no, ru.full_name AS recorded_by_name, pay.reversed_at
        FROM payments pay ${joinsFor('pay')} JOIN users ru ON ru.user_id = pay.recorded_by WHERE ${filters('pay', 'paid_on')}
        UNION ALL
        SELECT 'Deposit ' || lower(d.kind), NULL::bigint, d.txn_id, d.txn_date, p.name, un.unit_number,
               tu.full_name, d.amount, d.method, d.reference_no, ru.full_name, d.reversed_at
        FROM deposit_transactions d ${joinsFor('d')} JOIN users ru ON ru.user_id = d.recorded_by WHERE ${filters('d', 'txn_date')}
      ) x`;
    const cols = 'x.type, x.payment_id, x.deposit_txn_id, x.paid_on, x.property, x.unit_number, x.tenant_name, x.amount, x.method, x.reference_no, x.recorded_by_name, x.reversed_at';
    if (csv) {
      const { rows } = await pool.query(`SELECT ${cols} ${base} ORDER BY x.paid_on, x.payment_id NULLS LAST, x.deposit_txn_id LIMIT 5000`, params);
      const header = ['type', 'payment_id', 'deposit_txn_id', 'paid_on', 'property', 'unit_number', 'tenant_name', 'amount', 'method', 'reference_no', 'recorded_by_name', 'reversed_at'];
      const lines = [header.join(',')].concat(rows.map((r) => header.map((h) => csvCell(r[h])).join(',')));
      await audit({ actorId: me(req).id, action: 'REPORT_EXPORTED', ip: req.ip, details: { report: 'payments', rows: rows.length } });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="payments.csv"');
      return res.send(lines.join('\r\n'));
    }
    params.push(limit, offset);
    const { rows } = await pool.query(
      `SELECT COUNT(*) OVER()::int AS total, ${cols} ${base} ORDER BY x.paid_on DESC, x.payment_id DESC NULLS LAST, x.deposit_txn_id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    res.json({ data: rows.map(({ total, ...r }) => r), page, limit, total: rows[0] ? rows[0].total : 0 });
  } catch (e) { next(e); }
});

// Billed vs collected by month. Accountant only.
router.get('/reports/collections', requireRole(ACCT), async (req, res, next) => {
  try {
    const q = validate(req.query, { from: { type: 'date' }, to: { type: 'date' } });
    if (q.errors.length) return bad(res, q.errors);
    const today = await dbToday();
    const to = q.values.to || today;
    const from = q.values.from || (await pool.query(`SELECT (CURRENT_DATE - interval '6 months')::date::text AS d`)).rows[0].d;
    const f = propertyFilter(me(req), 3);
    const params = [from, to, ...f.params];
    let pf = '';
    if (req.query.propertyId) {
      const id = toId(req.query.propertyId); if (!id) return bad(res, ['Invalid propertyId.']);
      params.push(id); pf = ` AND p.property_id = $${params.length}`;
    }
    const monthly = (table, alias, dateCol, extraWhere) => pool.query(
      `SELECT to_char(date_trunc('month', ${alias}.${dateCol}), 'YYYY-MM') AS month, SUM(${alias}.amount)::text AS amount
       FROM ${table} ${alias} ${joinsFor(alias)}
       WHERE ${extraWhere} AND ${alias}.${dateCol} BETWEEN $1::date AND $2::date AND ${f.sql}${pf} GROUP BY 1`, params);
    const [rent, util, coll] = await Promise.all([
      monthly('rent_bills', 'rb', 'due_date', 'rb.voided_at IS NULL'),
      monthly('utility_bills', 'ub', 'due_date', 'ub.voided_at IS NULL'),
      monthly('payments', 'pay', 'paid_on', 'pay.reversed_at IS NULL'),
    ]);
    const outstanding = async (view) => (await pool.query(
      `SELECT COALESCE(SUM(bal.outstanding), 0)::text AS s FROM ${view} bal ${joinsFor('bal')}
       WHERE bal.status <> 'Voided' AND bal.due_date BETWEEN $1::date AND $2::date AND ${f.sql}${pf}`, params)).rows[0].s;
    const outCents = toCents(await outstanding('v_rent_bill_balances')) + toCents(await outstanding('v_utility_bill_balances'));

    // CHANGED (016): security deposits. They are shown apart from "collected": a deposit is the tenant's money
    // held for them, not rent or utility income. Received, refunded and kept count records dated in the period;
    // "held" is what is held today, whatever the period.
    const dep = (await pool.query(
      `SELECT COALESCE(SUM(d.amount) FILTER (WHERE d.kind = 'Received'), 0)::text AS received,
              COALESCE(SUM(d.amount) FILTER (WHERE d.kind = 'Refunded'), 0)::text AS refunded,
              COALESCE(SUM(d.amount) FILTER (WHERE d.kind = 'Kept'), 0)::text     AS kept
       FROM deposit_transactions d ${joinsFor('d')}
       WHERE d.reversed_at IS NULL AND d.txn_date BETWEEN $1::date AND $2::date AND ${f.sql}${pf}`, params)).rows[0];
    const fh = propertyFilter(me(req), 1);
    const heldParams = [...fh.params];
    const heldPf = pf ? ` AND p.property_id = $${heldParams.push(params[params.length - 1])}` : '';
    const held = (await pool.query(
      `SELECT COALESCE(SUM(db.held), 0)::text AS held, COALESCE(SUM(db.due) FILTER (WHERE l.status = 'Active'), 0)::text AS due
       FROM v_deposit_balances db ${joinsFor('db')} WHERE ${fh.sql}${heldPf}`, heldParams)).rows[0];

    const months = {};
    const put = (res_, key) => res_.rows.forEach((r) => { (months[r.month] = months[r.month] || { month: r.month, rent_billed: '0.00', utility_billed: '0.00', collected: '0.00' })[key] = r.amount; });
    put(rent, 'rent_billed'); put(util, 'utility_billed'); put(coll, 'collected');
    const rows = Object.values(months).sort((a, b) => a.month.localeCompare(b.month));
    const sum = (key) => fromCents(rows.reduce((s, r) => s + toCents(r[key]), 0));
    await audit({ actorId: me(req).id, action: 'REPORT_VIEWED', ip: req.ip, details: { report: 'collections' } });
    res.json({ from, to, rows, totals: { rent_billed: sum('rent_billed'), utility_billed: sum('utility_billed'), collected: sum('collected'), outstanding: fromCents(outCents),
      deposits_received: dep.received, deposits_refunded: dep.refunded, deposits_kept: dep.kept, deposits_held: held.held, deposits_due: held.due } });
  } catch (e) { next(e); }
});

router.get('/reports/overdue', requireRole(ACCT, 'Property Manager'), async (req, res, next) => {
  try {
    const f = propertyFilter(me(req), 1);
    const one = (view, idCol, type, extraCol) => pool.query(
      `SELECT '${type}' AS bill_type, bal.${idCol} AS bill_id, ${extraCol} AS detail, tu.full_name AS tenant_name,
              un.unit_number, p.name AS property, bal.due_date, (CURRENT_DATE - bal.due_date) AS days_overdue,
              bal.amount, bal.paid, bal.outstanding
       FROM ${view} bal ${joinsFor('bal')} WHERE bal.status = 'Overdue' AND ${f.sql}`, f.params);
    const [rent, util] = await Promise.all([
      one('v_rent_bill_balances', 'rent_bill_id', 'Rent', `'Rent'`),
      one('v_utility_bill_balances', 'utility_bill_id', 'Utility', 'bal.utility_type'),
    ]);
    const rows = rent.rows.concat(util.rows).sort((a, b) => b.days_overdue - a.days_overdue);
    const total = fromCents(rows.reduce((s, r) => s + toCents(r.outstanding), 0));
    res.json({ data: rows, count: rows.length, total_outstanding: total });
  } catch (e) { next(e); }
});

module.exports = router;
