import { get, post, put, qs } from '../api.js';
import { h, pageHeader, dataTable, pager, statusBadge, confirmDialog, formDialog, toast, money, fmtDate, fmtDateTime, alertBox, section, listHref, rememberList,
  historyList, textBlock, actionButton, runAction, localToday as today, shortValue, filterBar, isFiltered, resultsCount, listEmpty } from '../ui.js';
import { icon } from '../icons.js';
import { go } from '../router.js';

const ROLES = ['Tenant', 'Property Manager', 'Leasing Officer'];
const STAFF = ['Property Manager', 'Leasing Officer'];
const STATUSES = ['Pending', 'Under Review', 'Approved', 'Rejected', 'Withdrawn', 'Cancelled'];
const isStaff = (u) => STAFF.includes(u.role);
const FIELD_LABELS = { desired_start_date: 'Move-in date', occupants: 'Occupants', remarks: 'Remarks', status: 'Status' };
// History values: the move-in date is shown as a date; everything else as stored (cut to 80 characters).
const historyValue = (k, v) => shortValue(k === 'desired_start_date' && v ? fmtDate(v) : v);

// ---------------- available units ----------------
async function renderUnits(ctx) {
  const page = Math.max(1, parseInt(ctx.query.page, 10) || 1);
  const res = await get('/api/available-units' + qs({ page, limit: 10 }));
  const tenant = ctx.user.role === 'Tenant', noun = ['unit', 'units'];
  // No filters: the available-units API has none (recorded as a future improvement).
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
    : listEmpty({ total: res.total, path: '/available-units', query: ctx.query, noun, title: 'No units available right now',
        text: tenant ? 'Check back soon. New units appear here as soon as they are free.' : 'No units on your properties are open for applications right now.' });
  return h('div', null,
    pageHeader({ title: 'Available units', description: tenant ? 'Choose a unit and send your application.' : 'Units on your properties that tenants can apply for now.' }),
    resultsCount({ total: res.total, page, limit: res.limit, filtered: false, noun }),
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
  rememberList('/applications');
  const q = ctx.query, page = Math.max(1, parseInt(q.page, 10) || 1), staff = isStaff(ctx.user), tenant = ctx.user.role === 'Tenant';
  const res = await get('/api/applications' + qs({ search: q.search, status: q.status, page, limit: 10 }));
  const filters = filterBar({ label: 'Filter applications', path: '/applications', query: q, fields: [
    { name: 'search', label: 'Search', kind: 'search', placeholder: staff ? 'Applicant, unit, building or property' : 'Unit, building or property' },
    { name: 'status', label: 'Status', kind: 'select', allLabel: 'All statuses', options: STATUSES },
  ] });
  const filtered = isFiltered(q, ['search', 'status']), noun = ['application', 'applications'];
  const open = (a, text) => h('a', { href: `#/applications/${a.application_id}` }, text);
  const table = res.data.length ? dataTable({
    caption: 'Rental applications',
    columns: [
      // The first column opens the application: the applicant for staff, the unit for the tenant.
      ...(staff ? [{ label: 'Applicant', render: (a) => open(a, a.applicant_name) }] : []),
      { label: 'Unit', render: (a) => (staff ? `Unit ${a.unit_number}` : open(a, `Unit ${a.unit_number}`)) },
      { label: 'Property', render: (a) => `${a.property}, ${a.building}` },
      { label: 'Move-in', render: (a) => fmtDate(a.desired_start_date) }, { label: 'Submitted', render: (a) => fmtDate(a.submitted_at) },
      { label: 'Status', render: (a) => statusBadge(a.status) },
      { label: 'Actions', actions: true, align: 'end', render: (a) => h('div', { class: 'cell-actions' },
        h('a', { class: 'btn btn-ghost btn-sm', href: `#/applications/${a.application_id}`, 'aria-label': `View application for unit ${a.unit_number}` }, 'View'),
        a.can_edit ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': `Edit application for unit ${a.unit_number}`, onClick: () => editApplication(ctx, a) }, 'Edit') : null) },
    ], rows: res.data })
    : listEmpty({ filtered, total: res.total, path: '/applications', query: q, noun,
        title: 'No applications yet', text: staff ? 'New applications will appear here.' : 'You have not applied for a unit yet.',
        action: tenant ? h('a', { class: 'btn btn-primary', href: '#/available-units' }, 'Browse available units') : null });
  return h('div', null,
    pageHeader({ title: 'Applications', description: staff ? 'Review and decide on rental applications.' : 'The status of your rental applications.',
      actions: tenant ? [h('a', { class: 'btn btn-primary', href: '#/available-units' }, icon('plus', { size: 18 }), 'Apply for a unit')] : [] }),
    filters, resultsCount({ total: res.total, page, limit: res.limit, filtered, noun }),
    table, pager({ page, limit: res.limit, total: res.total, onPage: (n) => go('/applications' + qs({ ...q, page: n })) }));
}

// ---------------- detail ----------------
async function renderDetail(ctx) {
  const { data: a } = await get(`/api/applications/${ctx.params.id}`);
  const staff = isStaff(ctx.user), tenant = ctx.user.role === 'Tenant', open = ['Pending', 'Under Review'].includes(a.status);
  ctx.setTitle(`Application for unit ${a.unit_number}`);

  // Buttons follow the flags the server sends (can_edit, can_withdraw, can_cancel, can_create_lease). The server checks again.
  const actions = [];
  if (a.can_edit) actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => editApplication(ctx, a) }, icon('edit', { size: 18 }), 'Edit application'));
  if (a.can_withdraw) actions.push(actionButton({ label: 'Withdraw application', onClick: async () => {
    if (await confirmDialog({ title: 'Withdraw this application?', message: 'The unit will be offered to other applicants. A withdrawn application cannot be reopened.', confirmLabel: 'Withdraw application', danger: true })) {
      await runAction(() => post(`/api/applications/${a.application_id}/withdraw`), 'Application withdrawn.', ctx.reload);
    }
  } }));
  if (staff && a.status === 'Pending') actions.push(actionButton({ label: 'Start review', onClick: () => runAction(() => post(`/api/applications/${a.application_id}/review`), 'Moved to review.', ctx.reload) }));
  if (staff && open) {
    actions.push(h('button', { type: 'button', class: 'btn btn-primary', onClick: () => decide(ctx, a, 'Approved') }, icon('check', { size: 18 }), 'Approve'));
    actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => decide(ctx, a, 'Rejected') }, 'Reject'));
  }
  if (a.can_create_lease) actions.push(h('button', { type: 'button', class: 'btn btn-primary', onClick: () => createLease(ctx, a) }, icon('file', { size: 18 }), 'Create lease'));
  if (a.can_cancel) actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => cancelApplication(ctx, a, tenant) }, tenant ? 'Cancel application' : 'Release unit'));

  const notes = [];
  if (a.status === 'Approved' && staff && !a.lease_id) notes.push(alertBox('info', 'This application is approved and the unit is held for the applicant. Create the lease to continue, or release the unit if the applicant will not proceed.'));
  if (a.status === 'Approved' && a.lease_id) notes.push(alertBox('info', staff
    ? 'A lease has been created from this application, so it can no longer be cancelled. Manage the lease instead.'
    : 'A lease has been prepared from your application. Contact the leasing office if you no longer want the unit.'));
  if (a.status === 'Approved' && tenant && !a.lease_id) notes.push(alertBox('info', 'Your application is approved and the unit is held for you. The leasing office will prepare your lease. If you no longer want the unit, you can cancel the application.'));
  if (tenant && a.status === 'Under Review') notes.push(alertBox('info', 'Staff are reviewing your application, so it can no longer be edited. You can still withdraw it.'));
  if (a.status === 'Cancelled') notes.push(alertBox('info', a.cancellation_source === 'Tenant'
    ? (tenant ? 'You cancelled this approved application. The unit was released. It cannot be reopened; you can apply again if the unit is still available.' : 'The applicant cancelled this approved application. The unit was released.')
    : (tenant ? 'The leasing office cancelled this approved application and released the unit. The reason is shown below.' : 'Staff released the unit and cancelled this approved application.')));

  return h('div', null,
    pageHeader({ title: `Application for unit ${a.unit_number}`, description: `${a.property}, ${a.building}`, actions, status: statusBadge(a.status),
      back: { href: listHref('/applications'), label: 'Back to applications' },
      breadcrumbs: [{ label: 'Applications', href: listHref('/applications') }, { label: `Unit ${a.unit_number}` }] }),
    notes,
    h('div', { class: 'card card-summary' }, h('dl', { class: 'kv' },
      staff ? h('div', null, h('dt', null, 'Applicant'), h('dd', null, `${a.applicant_name} (${a.applicant_email})`)) : null,
      h('div', null, h('dt', null, 'Move-in date'), h('dd', null, fmtDate(a.desired_start_date))),
      h('div', null, h('dt', null, 'Occupants'), h('dd', null, String(a.occupants))),
      h('div', null, h('dt', null, 'Submitted'), h('dd', null, fmtDateTime(a.submitted_at))),
      a.decided_at ? h('div', null, h('dt', null, 'Decided'), h('dd', null, fmtDateTime(a.decided_at))) : null,
      a.cancelled_at ? h('div', null, h('dt', null, 'Cancelled'), h('dd', null, fmtDateTime(a.cancelled_at))) : null,
      a.cancelled_at ? h('div', null, h('dt', null, 'Cancelled by'), h('dd', null,
        a.cancellation_source === 'Tenant' ? (tenant ? 'You' : 'The applicant') : (staff && a.cancelled_by_name ? `${a.cancelled_by_name} (staff)` : 'Leasing office'))) : null,
      a.lease_id && staff ? h('div', null, h('dt', null, 'Lease'), h('dd', null, h('a', { href: `#/leases/${a.lease_id}` }, `Lease #${a.lease_id}`))) : null),
      textBlock('Applicant remarks', a.remarks),
      textBlock('Decision notes', a.decision_notes),
      textBlock('Reason for cancelling', a.cancellation_reason)),
    h('div', { class: 'mt-8' }, section('Activity history', historyList(a.history || [], { tenantView: tenant, labels: FIELD_LABELS, formatValue: historyValue,
      emptyText: 'No activity has been recorded for this application. Applications sent before history was added have none.' }))));
}

// Tenant: own application while Pending (move-in date, occupants, remarks).
// Staff: while Pending or Under Review (move-in date, occupants) with a reason. Staff never change the applicant's remarks.
function editApplication(ctx, a) {
  const staff = isStaff(ctx.user);
  const minDate = a.desired_start_date && String(a.desired_start_date).slice(0, 10) < today() ? undefined : today();
  formDialog({
    title: 'Edit application', submitLabel: 'Save changes',
    intro: staff
      ? `Application from ${a.applicant_name} for unit ${a.unit_number}. The applicant is told that staff changed it. The unit and the applicant's remarks cannot be changed here.`
      : 'You can edit your application until staff start reviewing it. To apply for a different unit, withdraw this application and apply again. Every change is recorded in the history.',
    fields: [
      { name: 'desired_start_date', label: 'Move-in date', type: 'date', required: true, min: minDate },
      { name: 'occupants', label: 'Number of occupants', type: 'number', required: true, min: 1, max: 20 },
      staff
        ? { name: 'reason', label: 'Reason for the change', type: 'textarea', required: true, maxlength: 500, hint: 'Required. Kept in the history for staff.' }
        : { name: 'remarks', label: 'Anything the leasing team should know?', type: 'textarea', maxlength: 1000, hint: 'Optional' },
    ],
    initial: { desired_start_date: String(a.desired_start_date || '').slice(0, 10), occupants: a.occupants, ...(staff ? {} : { remarks: a.remarks || '' }) },
    onSubmit: async (v) => {
      const body = { desired_start_date: v.desired_start_date, occupants: v.occupants };
      if (staff) body.reason = v.reason; else body.remarks = v.remarks;
      await put(`/api/applications/${a.application_id}`, body);
      toast('Application updated.'); ctx.reload();
    },
  });
}

// Approved application, no lease yet. Tenant: "Cancel application". Staff (assigned property): "Release unit".
function cancelApplication(ctx, a, tenant) {
  formDialog({
    title: tenant ? 'Cancel your approved application?' : `Release unit ${a.unit_number}?`,
    submitLabel: tenant ? 'Cancel application' : 'Release unit', danger: true,
    intro: tenant
      ? 'The unit will be released and offered to other applicants. A cancelled application cannot be reopened.'
      : `The approval for ${a.applicant_name} is cancelled and the unit becomes available to other applicants at once. This cannot be undone.`,
    extra: tenant ? null : alertBox('warn', 'The applicant will see the reason you write here. Keep it clear and professional.'),
    fields: [{ name: 'reason', label: tenant ? 'Why are you cancelling?' : 'Reason (shown to the applicant)', type: 'textarea', required: true, maxlength: 1000 }],
    onSubmit: async (v) => {
      await post(`/api/applications/${a.application_id}/cancel`, { reason: v.reason });
      toast(tenant ? 'Application cancelled.' : 'Unit released. The application is cancelled.'); ctx.reload();
    },
  });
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
  { path: '/available-units', title: 'Available units', roles: ROLES, nav: { label: 'Available units', icon: 'door', group: 'leasing' }, render: renderUnits },
  { path: '/applications', title: 'Applications', roles: ROLES, nav: { label: 'Applications', icon: 'clipboard', group: 'leasing' }, render: renderList },
  { path: '/applications/:id', title: 'Application', roles: ROLES, render: renderDetail },
];
