// Role-specific dashboards built from live database queries. GET /api/dashboard
const express = require('express');
const pool = require('../db/pool');
const { requireAuth } = require('../middleware/auth');
const { propertyFilter } = require('../services/access');

const router = express.Router();
const q = async (sql, params = []) => (await pool.query(sql, params)).rows;
const q1 = async (sql, params = []) => (await q(sql, params))[0];

const PJ = (a) => `JOIN units un ON un.unit_id = ${a}.unit_id JOIN buildings b ON b.building_id = un.building_id JOIN properties p ON p.property_id = b.property_id`;
const LJ = (a) => `JOIN leases l ON l.lease_id = ${a}.lease_id ${PJ('l')}`;
const WARN = `(SELECT value::int FROM system_settings WHERE key = 'lease_expiry_warning_days')`;
const countMap = (rows, keys) => Object.fromEntries(keys.map((k) => [k, (rows.find((r) => r.s === k) || { n: 0 }).n]));
const unread = async (uid) => (await q1('SELECT COUNT(*)::int AS n FROM notice_recipients WHERE user_id = $1 AND read_at IS NULL', [uid])).n;

// Everything a property-scoped user (owner/manager/leasing/accountant) may need, limited to their properties
async function propertyStats(u) {
  const f = propertyFilter(u, 1), P = f.params;
  const [units, leases, expiring, apps, maint, complaints, insp, overdueRent, overdueUtil, props] = await Promise.all([
    q(`SELECT o.effective_status AS s, COUNT(*)::int AS n FROM v_unit_occupancy o JOIN buildings b ON b.building_id = o.building_id
       JOIN properties p ON p.property_id = b.property_id WHERE p.archived_at IS NULL AND ${f.sql} GROUP BY 1`, P),
    q(`SELECT l.status AS s, COUNT(*)::int AS n FROM leases l ${PJ('l')} WHERE ${f.sql} GROUP BY 1`, P),
    q1(`SELECT COUNT(*)::int AS n FROM leases l ${PJ('l')} WHERE l.status = 'Active' AND l.end_date BETWEEN CURRENT_DATE AND CURRENT_DATE + ${WARN} AND ${f.sql}`, P),
    q(`SELECT a.status AS s, COUNT(*)::int AS n FROM rental_applications a ${PJ('a')}
       WHERE (a.status IN ('Pending','Under Review') OR (a.status = 'Approved' AND NOT EXISTS (SELECT 1 FROM leases l2 WHERE l2.application_id = a.application_id)))
         AND ${f.sql} GROUP BY 1`, P),
    q(`SELECT mr.status AS s, COUNT(*)::int AS n, COUNT(*) FILTER (WHERE mr.priority = 'Urgent')::int AS urgent
       FROM maintenance_requests mr ${PJ('mr')} WHERE mr.status IN ('Pending','Assigned','In Progress') AND ${f.sql} GROUP BY 1`, P),
    q1(`SELECT COUNT(*)::int AS n FROM complaints c ${PJ('c')} WHERE c.status IN ('Open','Under Review') AND ${f.sql}`, P),
    q1(`SELECT COUNT(*)::int AS n FROM inspections i ${PJ('i')} WHERE i.status = 'Scheduled' AND i.scheduled_for BETWEEN CURRENT_DATE AND CURRENT_DATE + 7 AND ${f.sql}`, P),
    q1(`SELECT COUNT(*)::int AS n, COALESCE(SUM(bal.outstanding), 0)::text AS total FROM v_rent_bill_balances bal ${LJ('bal')} WHERE bal.status = 'Overdue' AND ${f.sql}`, P),
    q1(`SELECT COUNT(*)::int AS n, COALESCE(SUM(bal.outstanding), 0)::text AS total FROM v_utility_bill_balances bal ${LJ('bal')} WHERE bal.status = 'Overdue' AND ${f.sql}`, P),
    q1(`SELECT COUNT(*)::int AS properties, (SELECT COUNT(*)::int FROM buildings b JOIN properties p ON p.property_id = b.property_id
         WHERE b.archived_at IS NULL AND p.archived_at IS NULL AND ${f.sql}) AS buildings FROM properties p WHERE p.archived_at IS NULL AND ${f.sql}`, P),
  ]);
  const uc = countMap(units, ['Vacant', 'Occupied', 'Reserved', 'Under Maintenance']);
  const total = uc.Vacant + uc.Occupied + uc.Reserved + uc['Under Maintenance'];
  return {
    portfolio: { properties: props.properties, buildings: props.buildings },
    units: { total, vacant: uc.Vacant, occupied: uc.Occupied, reserved: uc.Reserved, under_maintenance: uc['Under Maintenance'],
             occupancy_rate: total ? Math.round((uc.Occupied / total) * 1000) / 10 : 0 },
    leases: { ...countMap(leases, ['Draft', 'Pending Approval', 'Active', 'Expired', 'Terminated']), expiring_soon: expiring.n },
    applications: countMap(apps, ['Pending', 'Under Review', 'Approved']),
    maintenance: { ...countMap(maint, ['Pending', 'Assigned', 'In Progress']), urgent: maint.reduce((s, r) => s + r.urgent, 0) },
    open_complaints: complaints.n,
    inspections_next_7_days: insp.n,
    overdue_rent: { count: overdueRent.n, outstanding: overdueRent.total },
    overdue_utilities: { count: overdueUtil.n, outstanding: overdueUtil.total },
  };
}

// Billed vs collected for the last 6 months (aggregates only, no tenant detail)
async function collectionsSeries(u) {
  const f = propertyFilter(u, 1);
  return q(
    `WITH months AS (SELECT generate_series(date_trunc('month', CURRENT_DATE) - interval '5 months', date_trunc('month', CURRENT_DATE), interval '1 month') AS m),
     billed AS (SELECT date_trunc('month', x.due_date) AS m, SUM(x.amount) AS amt
                FROM (SELECT lease_id, due_date, amount FROM rent_bills WHERE voided_at IS NULL
                      UNION ALL SELECT lease_id, due_date, amount FROM utility_bills WHERE voided_at IS NULL) x
                ${LJ('x')} WHERE ${f.sql} GROUP BY 1),
     collected AS (SELECT date_trunc('month', pay.paid_on) AS m, SUM(pay.amount) AS amt
                   FROM payments pay ${LJ('pay')} WHERE pay.reversed_at IS NULL AND ${f.sql} GROUP BY 1)
     SELECT to_char(months.m, 'YYYY-MM') AS month, COALESCE(billed.amt, 0)::text AS billed, COALESCE(collected.amt, 0)::text AS collected
     FROM months LEFT JOIN billed ON billed.m = months.m LEFT JOIN collected ON collected.m = months.m ORDER BY 1`, f.params);
}

const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, obj[k]]));

const BUILDERS = {
  'Administrator': async () => {
    const [byRole, locked, failed, denied, recent] = await Promise.all([
      q(`SELECT r.name AS role, COUNT(*)::int AS total, COUNT(*) FILTER (WHERE u.is_active)::int AS active FROM users u JOIN roles r ON r.role_id = u.role_id GROUP BY 1 ORDER BY 1`),
      q1(`SELECT COUNT(*)::int AS n FROM users WHERE locked_until > now()`),
      q1(`SELECT COUNT(*)::int AS n FROM audit_logs WHERE action = 'LOGIN_FAILED' AND occurred_at > now() - interval '24 hours'`),
      q1(`SELECT COUNT(*)::int AS n FROM audit_logs WHERE outcome = 'DENIED' AND occurred_at > now() - interval '24 hours'`),
      q(`SELECT a.occurred_at, a.action, a.outcome, u.full_name AS actor_name FROM audit_logs a LEFT JOIN users u ON u.user_id = a.actor_user_id ORDER BY a.audit_id DESC LIMIT 10`),
    ]);
    return { users: { total: byRole.reduce((s, r) => s + r.total, 0), active: byRole.reduce((s, r) => s + r.active, 0), by_role: byRole },
             security_last_24h: { failed_logins: failed.n, denied_requests: denied.n, locked_accounts: locked.n }, recent_activity: recent };
  },
  'Property Manager': async (u) => propertyStats(u),
  'Leasing Officer': async (u) => pick(await propertyStats(u), ['portfolio', 'units', 'leases', 'applications']),
  'Property Owner': async (u) => {
    const s = await propertyStats(u);
    return { ...pick(s, ['portfolio', 'units']), leases: { active: s.leases.Active, expiring_soon: s.leases.expiring_soon },
             overdue_rent: s.overdue_rent, collections: await collectionsSeries(u) };
  },
  'Accountant': async (u) => {
    const f = propertyFilter(u, 1), P = f.params;
    const [series, outstanding, overdueRent, overdueUtil, unpaidUtil, paid] = await Promise.all([
      collectionsSeries(u),
      q1(`SELECT (COALESCE((SELECT SUM(bal.outstanding) FROM v_rent_bill_balances bal ${LJ('bal')} WHERE bal.status NOT IN ('Paid','Voided') AND ${f.sql}), 0)
                + COALESCE((SELECT SUM(bal.outstanding) FROM v_utility_bill_balances bal ${LJ('bal')} WHERE bal.status NOT IN ('Paid','Voided') AND ${f.sql}), 0))::text AS total`, P),
      q1(`SELECT COUNT(*)::int AS n, COALESCE(SUM(bal.outstanding), 0)::text AS total FROM v_rent_bill_balances bal ${LJ('bal')} WHERE bal.status = 'Overdue' AND ${f.sql}`, P),
      q1(`SELECT COUNT(*)::int AS n, COALESCE(SUM(bal.outstanding), 0)::text AS total FROM v_utility_bill_balances bal ${LJ('bal')} WHERE bal.status = 'Overdue' AND ${f.sql}`, P),
      q1(`SELECT COUNT(*)::int AS n, COALESCE(SUM(bal.outstanding), 0)::text AS total FROM v_utility_bill_balances bal ${LJ('bal')}
          WHERE bal.status IN ('Unpaid','Partially Paid','Overdue') AND ${f.sql}`, P),
      q1(`SELECT COUNT(*)::int AS n, COALESCE(SUM(pay.amount), 0)::text AS total FROM payments pay ${LJ('pay')}
          WHERE pay.reversed_at IS NULL AND date_trunc('month', pay.paid_on) = date_trunc('month', CURRENT_DATE) AND ${f.sql}`, P),
    ]);
    const thisMonth = series[series.length - 1] || { billed: '0', collected: '0' };
    return { this_month: { billed: thisMonth.billed, collected: thisMonth.collected, payments_recorded: paid.n },
             outstanding_total: outstanding.total, overdue_rent: { count: overdueRent.n, outstanding: overdueRent.total },
             overdue_utilities: { count: overdueUtil.n, outstanding: overdueUtil.total }, unpaid_utilities: { count: unpaidUtil.n, outstanding: unpaidUtil.total },
             collections: series };
  },
  'Tenant': async (u) => {
    const [lease, rent, util, maint, complaints, apps, notices] = await Promise.all([
      q1(`SELECT l.lease_id, un.unit_number, p.name AS property, l.monthly_rent, l.start_date, l.end_date, (l.end_date - CURRENT_DATE) AS days_left
          FROM leases l JOIN tenants t ON t.tenant_id = l.tenant_id ${PJ('l')} WHERE t.user_id = $1 AND l.status = 'Active' ORDER BY l.end_date LIMIT 1`, [u.id]),
      q1(`SELECT COALESCE(SUM(bal.outstanding), 0)::text AS outstanding, COUNT(*) FILTER (WHERE bal.status = 'Overdue')::int AS overdue_count, MIN(bal.due_date) AS next_due
          FROM v_rent_bill_balances bal JOIN leases l ON l.lease_id = bal.lease_id JOIN tenants t ON t.tenant_id = l.tenant_id
          WHERE t.user_id = $1 AND bal.status IN ('Unpaid','Partially Paid','Overdue')`, [u.id]),
      q1(`SELECT COALESCE(SUM(bal.outstanding), 0)::text AS outstanding, COUNT(*)::int AS count
          FROM v_utility_bill_balances bal JOIN leases l ON l.lease_id = bal.lease_id JOIN tenants t ON t.tenant_id = l.tenant_id
          WHERE t.user_id = $1 AND bal.status IN ('Unpaid','Partially Paid','Overdue')`, [u.id]),
      q1(`SELECT COUNT(*)::int AS n FROM maintenance_requests WHERE submitted_by = $1 AND status IN ('Pending','Assigned','In Progress')`, [u.id]),
      q1(`SELECT COUNT(*)::int AS n FROM complaints c JOIN tenants t ON t.tenant_id = c.tenant_id WHERE t.user_id = $1 AND c.status IN ('Open','Under Review')`, [u.id]),
      q1(`SELECT COUNT(*)::int AS n FROM rental_applications WHERE applicant_user_id = $1 AND status IN ('Pending','Under Review')`, [u.id]),
      unread(u.id),
    ]);
    return { lease: lease || null, rent: { outstanding: rent.outstanding, overdue_count: rent.overdue_count, next_due: rent.next_due },
             utilities: { outstanding: util.outstanding, unpaid_count: util.count }, open_maintenance_requests: maint.n,
             open_complaints: complaints.n, open_applications: apps.n, unread_notices: notices };
  },
  'Maintenance Staff': async (u) => {
    const [jobs, insp, notices] = await Promise.all([
      q(`SELECT mr.status AS s, COUNT(*)::int AS n, COUNT(*) FILTER (WHERE mr.priority = 'Urgent')::int AS urgent
         FROM maintenance_requests mr JOIN maintenance_assignments ma ON ma.request_id = mr.request_id AND ma.is_current
         WHERE ma.staff_user_id = $1 AND mr.status IN ('Assigned','In Progress') GROUP BY 1`, [u.id]),
      q1(`SELECT COUNT(*)::int AS n FROM inspections WHERE inspector_id = $1 AND status = 'Scheduled' AND scheduled_for BETWEEN CURRENT_DATE AND CURRENT_DATE + 7`, [u.id]),
      unread(u.id),
    ]);
    return { assigned_jobs: { ...countMap(jobs, ['Assigned', 'In Progress']), urgent: jobs.reduce((s, r) => s + r.urgent, 0) },
             inspections_next_7_days: insp.n, unread_notices: notices };
  },
};

router.get('/dashboard', requireAuth, async (req, res, next) => {
  try {
    const u = req.session.user;
    const build = BUILDERS[u.role];
    if (!build) return res.status(403).json({ error: 'No dashboard is available for your role.' });
    res.json({ role: u.role, generated_at: new Date().toISOString(), ...(await build(u)) });
  } catch (e) { next(e); }
});

module.exports = router;
