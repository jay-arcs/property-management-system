import { get, post, qs } from '../api.js';
import { h, pageHeader, dataTable, pager, statusBadge, emptyState, confirmDialog, formDialog, toast, money, fmtDate, fmtDateTime, nextId, alertBox } from '../ui.js';
import { icon } from '../icons.js';
import { go } from '../router.js';

const ROLES = ['Tenant', 'Property Manager', 'Leasing Officer'];
const STAFF = ['Property Manager', 'Leasing Officer'];
const STATUSES = ['Pending', 'Under Review', 'Approved', 'Rejected', 'Withdrawn'];
const isStaff = (u) => STAFF.includes(u.role);
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);   // local date

// ---------------- available units ----------------
async function renderUnits(ctx) {
  const page = Math.max(1, parseInt(ctx.query.page, 10) || 1);
  const res = await get('/api/available-units' + qs({ page, limit: 10 }));
  const tenant = ctx.user.role === 'Tenant';
  const table = res.data.length ? dataTable({
    caption: 'Available units',
    columns: [
      { label: 'Property', render: (u) => `${u.property} (${u.city})` }, { label: 'Building', key: 'building' },
      { label: 'Unit', key: 'unit_number' }, { label: 'Type', key: 'unit_type' },
      { label: 'Area', align: 'end', render: (u) => (u.floor_area_sqm ? `${u.floor_area_sqm} sqm` : null) },
      { label: 'Monthly rent', align: 'end', render: (u) => money(u.rental_rate) },
      ...(tenant ? [{ label: 'Actions', actions: true, align: 'end', render: (u) =>
        h('button', { type: 'button', class: 'btn btn-primary btn-sm', 'aria-label': `Apply for unit ${u.unit_number} at ${u.property}`, onClick: () => apply(ctx, u) }, 'Apply') }] : []),
    ], rows: res.data })
    : emptyState({ title: 'No units available right now', text: 'Check back soon. New units appear here as soon as they are free.' });
  return h('div', null,
    pageHeader({ title: 'Available units', description: tenant ? 'Choose a unit and send your application.' : 'Vacant units on your properties.' }),
    table, pager({ page, limit: res.limit, total: res.total, onPage: (n) => go('/available-units' + qs({ page: n })) }));
}

function apply(ctx, u) {
  formDialog({
    title: `Apply for unit ${u.unit_number}`, intro: `${u.property}, ${u.building} · ${money(u.rental_rate)} per month`, submitLabel: 'Send application',
    fields: [
      { name: 'desired_start_date', label: 'Move-in date', type: 'date', required: true, min: today() },
      { name: 'occupants', label: 'Number of occupants', type: 'number', required: true, min: 1, max: 20 },
      { name: 'remarks', label: 'Anything the leasing team should know?', type: 'textarea', maxlength: 1000, hint: 'Optional' },
    ],
    initial: { occupants: 1 },
    onSubmit: async (v) => {
      const r = await post('/api/applications', { unit_id: u.unit_id, ...v });
      toast('Application sent.'); go(`/applications/${r.data.application_id}`);
    },
  });
}

// ---------------- list ----------------
async function renderList(ctx) {
  const q = ctx.query, page = Math.max(1, parseInt(q.page, 10) || 1), staff = isStaff(ctx.user);
  const res = await get('/api/applications' + qs({ status: q.status, page, limit: 10 }));
  const sid = nextId('st');
  const filters = h('form', { class: 'filters', role: 'search', 'aria-label': 'Filter applications' },
    h('div', { class: 'field' }, h('label', { for: sid }, 'Status'),
      h('select', { id: sid, name: 'status', value: q.status || '' }, h('option', { value: '' }, 'All statuses'), STATUSES.map((s) => h('option', { value: s }, s)))),
    h('div', { class: 'filters-actions' }, h('button', { type: 'submit', class: 'btn btn-primary' }, 'Apply filter'),
      h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => go('/applications') }, 'Reset')));
  filters.addEventListener('submit', (e) => { e.preventDefault(); go('/applications' + qs({ status: filters.status.value })); });

  const table = res.data.length ? dataTable({
    caption: 'Rental applications',
    columns: [
      ...(staff ? [{ label: 'Applicant', key: 'applicant_name' }] : []),
      { label: 'Unit', render: (a) => h('a', { href: `#/applications/${a.application_id}` }, `Unit ${a.unit_number}`) },
      { label: 'Property', render: (a) => `${a.property}, ${a.building}` },
      { label: 'Move-in', render: (a) => fmtDate(a.desired_start_date) }, { label: 'Submitted', render: (a) => fmtDate(a.submitted_at) },
      { label: 'Status', render: (a) => statusBadge(a.status) },
    ], rows: res.data })
    : emptyState({ title: 'No applications found', text: q.status ? 'Try a different status.' : (staff ? 'New applications will appear here.' : 'You have not applied for a unit yet.'),
        action: ctx.user.role === 'Tenant' ? h('a', { class: 'btn btn-primary', href: '#/available-units' }, 'Browse available units') : null });
  return h('div', null,
    pageHeader({ title: 'Applications', description: staff ? 'Review and decide on rental applications.' : 'The status of your rental applications.',
      actions: ctx.user.role === 'Tenant' ? [h('a', { class: 'btn btn-primary', href: '#/available-units' }, icon('plus', { size: 18 }), 'Apply for a unit')] : [] }),
    filters, table, pager({ page, limit: res.limit, total: res.total, onPage: (n) => go('/applications' + qs({ ...q, page: n })) }));
}

// ---------------- detail ----------------
async function renderDetail(ctx) {
  const { data: a } = await get(`/api/applications/${ctx.params.id}`);
  const staff = isStaff(ctx.user), open = ['Pending', 'Under Review'].includes(a.status);
  ctx.setTitle(`Application for unit ${a.unit_number}`);
  const done = (msg) => { toast(msg); ctx.reload(); };
  const run = async (fn, msg) => { try { await fn(); done(msg); } catch (e) { toast(e.message, 'error'); } };

  const actions = [];
  if (ctx.user.role === 'Tenant' && open) actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: async () => {
    if (await confirmDialog({ title: 'Withdraw this application?', message: 'The unit will be offered to other applicants.', confirmLabel: 'Withdraw application', danger: true })) run(() => post(`/api/applications/${a.application_id}/withdraw`), 'Application withdrawn.');
  } }, 'Withdraw application'));
  if (staff && a.status === 'Pending') actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => run(() => post(`/api/applications/${a.application_id}/review`), 'Moved to review.') }, 'Start review'));
  if (staff && open) {
    actions.push(h('button', { type: 'button', class: 'btn btn-primary', onClick: () => decide(ctx, a, 'Approved') }, icon('check', { size: 18 }), 'Approve'));
    actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => decide(ctx, a, 'Rejected') }, 'Reject'));
  }
  if (staff && a.status === 'Approved') actions.push(h('button', { type: 'button', class: 'btn btn-primary', onClick: () => createLease(ctx, a) }, icon('file', { size: 18 }), 'Create lease'));

  return h('div', null,
    pageHeader({ title: `Application for unit ${a.unit_number}`, description: `${a.property}, ${a.building}`, actions,
      breadcrumbs: [{ label: 'Applications', href: '#/applications' }, { label: `Unit ${a.unit_number}` }] }),
    a.status === 'Approved' && staff ? alertBox('info', 'This application is approved and the unit is held for the applicant. Create the lease to continue.') : null,
    h('div', { class: 'card' }, h('dl', { class: 'kv' },
      h('div', null, h('dt', null, 'Status'), h('dd', null, statusBadge(a.status))),
      staff ? h('div', null, h('dt', null, 'Applicant'), h('dd', null, `${a.applicant_name} (${a.applicant_email})`)) : null,
      h('div', null, h('dt', null, 'Move-in date'), h('dd', null, fmtDate(a.desired_start_date))),
      h('div', null, h('dt', null, 'Occupants'), h('dd', null, String(a.occupants))),
      h('div', null, h('dt', null, 'Submitted'), h('dd', null, fmtDateTime(a.submitted_at))),
      a.decided_at ? h('div', null, h('dt', null, 'Decided'), h('dd', null, fmtDateTime(a.decided_at))) : null),
      a.remarks ? h('div', { style: 'margin-top:1rem' }, h('h2', { class: 'section-title' }, 'Applicant remarks'), h('p', null, a.remarks)) : null,
      a.decision_notes ? h('div', { style: 'margin-top:1rem' }, h('h2', { class: 'section-title' }, 'Decision notes'), h('p', null, a.decision_notes)) : null));
}

function decide(ctx, a, decision) {
  const approve = decision === 'Approved';
  formDialog({
    title: approve ? 'Approve this application?' : 'Reject this application?', submitLabel: approve ? 'Approve application' : 'Reject application', danger: !approve,
    intro: approve ? 'The unit will be held for this applicant until a lease is created.' : 'The applicant will see your notes.',
    fields: [{ name: 'notes', label: approve ? 'Notes (optional)' : 'Reason for rejecting', type: 'textarea', required: !approve, maxlength: 1000 }],
    onSubmit: async (v) => { await post(`/api/applications/${a.application_id}/decide`, { decision, notes: v.notes }); toast(`Application ${decision.toLowerCase()}.`); ctx.reload(); },
  });
}

function createLease(ctx, a) {
  formDialog({
    title: 'Create lease', submitLabel: 'Create draft lease', intro: `Draft lease for ${a.applicant_name}, unit ${a.unit_number}. A manager approves it after you submit it.`,
    fields: [
      { name: 'start_date', label: 'Lease start date', type: 'date', required: true },
      { name: 'end_date', label: 'Lease end date', type: 'date', required: true },
      { name: 'monthly_rent', label: 'Monthly rent (PHP)', type: 'number', min: 0, step: '0.01', hint: "Leave blank to use the unit's listed rent." },
      { name: 'deposit', label: 'Security deposit (PHP)', type: 'number', min: 0, step: '0.01' },
      { name: 'rent_due_day', label: 'Rent due day of the month', type: 'number', min: 1, max: 28, hint: 'Between 1 and 28. Defaults to 5.' },
    ],
    initial: { start_date: a.desired_start_date },
    onSubmit: async (v) => { const r = await post('/api/leases', { application_id: a.application_id, ...v }); toast('Draft lease created.'); go(`/leases/${r.data.lease_id}`); },
  });
}

export const routes = [
  { path: '/available-units', title: 'Available units', roles: ROLES, nav: { label: 'Available units', icon: 'door' }, render: renderUnits },
  { path: '/applications', title: 'Applications', roles: ROLES, nav: { label: 'Applications', icon: 'clipboard' }, render: renderList },
  { path: '/applications/:id', title: 'Application', roles: ROLES, render: renderDetail },
];
