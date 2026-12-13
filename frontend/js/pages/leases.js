import { get, post, put, qs, ApiError, getAll } from '../api.js';
import { h, pageHeader, dataTable, pager, statusBadge, confirmDialog, formDialog, toast, money, fmtDate, fmtDateTime, alertBox, section, listHref, rememberList,
  actionButton, runAction, textBlock, filterBar, isFiltered, resultsCount, listEmpty, printButton, historyList } from '../ui.js';
import { icon } from '../icons.js';
import { go } from '../router.js';

const READERS = ['Tenant', 'Property Owner', 'Property Manager', 'Leasing Officer', 'Accountant'];
const STAFF = ['Property Manager', 'Leasing Officer'];
const STATUSES = ['Draft', 'Pending Approval', 'Active', 'Expired', 'Terminated', 'Cancelled'];
const MAX_FILE = 10 * 1024 * 1024;

const leaseFields = [
  { name: 'start_date', label: 'Lease start date', type: 'date', required: true },
  { name: 'end_date', label: 'Lease end date', type: 'date', required: true },
  { name: 'monthly_rent', label: 'Monthly rent (PHP)', type: 'number', min: 0, step: '0.01' },
  { name: 'deposit', label: 'Security deposit (PHP)', type: 'number', min: 0, step: '0.01' },
  { name: 'rent_due_day', label: 'Rent due day of the month', type: 'number', min: 1, max: 28, hint: 'Between 1 and 28.' },
];
// Date strings (YYYY-MM-DD) for the renewal form
const toDay = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const isoOf = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = toDay(s); d.setUTCDate(d.getUTCDate() + n); return isoOf(d); };
function addMonths(s, n) {
  const d = toDay(s), day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return isoOf(d);
}
// Same term length as the current lease: whole months when it was whole months, otherwise the same number of days.
function renewalDates(l) {
  const start = addDays(l.end_date, 1);
  const a = toDay(l.start_date), b = toDay(start);
  const months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  if (months > 0 && addMonths(l.start_date, months) === start) return { start_date: start, end_date: addDays(addMonths(start, months), -1) };
  return { start_date: start, end_date: addDays(start, Math.round((toDay(l.end_date) - a) / 86400000)) };
}
const statusCell = (l) => (l.renewal_of ? h('span', { class: 'badge-group' }, statusBadge(l.status), h('span', { class: 'badge badge-info' }, 'Renewal')) : statusBadge(l.status));
const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

// ---------------- list ----------------
async function renderList(ctx) {
  rememberList('/leases');
  const q = ctx.query, page = Math.max(1, parseInt(q.page, 10) || 1);
  const showTenant = ctx.user.role !== 'Tenant', staff = STAFF.includes(ctx.user.role);
  const [res, props] = await Promise.all([
    get('/api/leases' + qs({ status: q.status, expiring: q.expiring === 'true' ? 'true' : '', propertyId: showTenant ? q.propertyId : undefined, page, limit: 10 })),
    showTenant ? getAll('/api/properties').then((r) => r.data, () => []) : Promise.resolve([]),     // a failed picklist only hides the filter
  ]);
  const filters = filterBar({ label: 'Filter leases', path: '/leases', query: q, fields: [
    ...(props.length ? [{ name: 'propertyId', label: 'Property', kind: 'select', allLabel: 'All properties', options: props.map((p) => ({ value: String(p.property_id), label: p.name })) }] : []),
    { name: 'status', label: 'Status', kind: 'select', allLabel: 'All statuses', options: STATUSES },
    { name: 'expiring', label: 'Expiring soon only', kind: 'check' },
  ] });
  const filtered = isFiltered(q, ['status', 'expiring', ...(showTenant ? ['propertyId'] : [])]), noun = ['lease', 'leases'];
  const open = (l, text) => h('a', { href: `#/leases/${l.lease_id}` }, text);
  const table = res.data.length ? dataTable({
    caption: 'Leases',
    columns: [
      // The first column opens the lease: the tenant for staff, owners and accountants, the unit for the tenant.
      ...(showTenant ? [{ label: 'Tenant', render: (l) => open(l, l.tenant_name) }] : []),
      { label: 'Unit', render: (l) => (showTenant ? `Unit ${l.unit_number}` : open(l, `Unit ${l.unit_number}`)) },
      { label: 'Property', render: (l) => `${l.property}, ${l.building}` },
      { label: 'Term', render: (l) => `${fmtDate(l.start_date)} – ${fmtDate(l.end_date)}` },
      { label: 'Monthly rent', align: 'end', render: (l) => money(l.monthly_rent) },
      { label: 'Status', render: statusCell },
      { label: 'Time left', render: (l) => (l.status !== 'Active' ? null : l.renewal_lease_id ? h('span', { class: 'badge-group' }, `${l.days_left} days`, h('span', { class: 'badge badge-neutral' }, 'Renewal drafted')) : `${l.days_left} days`) },
    ], rows: res.data })
    : listEmpty({ filtered, total: res.total, path: '/leases', query: q, noun,
        title: 'No leases yet', text: showTenant ? 'Leases will appear here once they are created.' : 'Your lease will appear here once the leasing office prepares it.' });
  return h('div', null,
    pageHeader({ title: 'Leases', description: showTenant ? 'Lease agreements on the properties you can see.' : 'Your lease agreements.',
      actions: staff ? [actionButton({ label: 'New lease', icon: 'plus', kind: 'primary', onClick: () => newLease(ctx) })] : [] }),
    filters, resultsCount({ total: res.total, page, limit: res.limit, filtered, noun }),
    table, pager({ page, limit: res.limit, total: res.total, onPage: (n) => go('/leases' + qs({ ...q, page: n })) }));
}

async function newLease(ctx) {
  let tenants, units;
  try { [tenants, units] = await Promise.all([getAll('/api/tenants'), getAll('/api/units?status=Vacant')]); }
  catch (e) { toast(e.message, 'error'); return; }
  if (!tenants.data.length || !units.data.length) {
    toast(!units.data.length ? 'There are no vacant units to lease.' : 'There are no tenants yet. A tenant appears here after an application is approved.', 'error'); return;
  }
  formDialog({
    title: 'New lease', submitLabel: 'Create draft lease', intro: 'Tip: for a new applicant, approve their application first, then create the lease from it.',
    fields: [
      { name: 'tenant_id', label: 'Tenant', type: 'select', required: true, placeholder: 'Choose a tenant', options: tenants.data.map((t) => ({ value: t.tenant_id, label: `${t.full_name} (${t.email})` })) },
      { name: 'unit_id', label: 'Vacant unit', type: 'select', required: true, placeholder: 'Choose a unit',
        options: units.data.map((u) => ({ value: u.unit_id, label: `${u.property}, ${u.building}, unit ${u.unit_number} (${money(u.rental_rate)})` })) },
      ...leaseFields,
    ],
    onSubmit: async (v) => { const r = await post('/api/leases', v); toast('Draft lease created.'); go(`/leases/${r.data.lease_id}`); },
  });
}

// ---------------- detail ----------------
async function renderDetail(ctx) {
  const id = ctx.params.id, role = ctx.user.role;
  const staff = STAFF.includes(role), isMgr = role === 'Property Manager';
  const canSeeContracts = role === 'Tenant' || staff;
  const [{ data: l }, { data: amendments }, contracts] = await Promise.all([
    get(`/api/leases/${id}`), get(`/api/leases/${id}/amendments`), canSeeContracts ? get(`/api/leases/${id}/contracts`) : Promise.resolve(null),
  ]);
  ctx.setTitle(`Lease for unit ${l.unit_number}`);
  const iPrepared = String(l.prepared_by) === String(ctx.user.id);
  const run = (fn, msg) => runAction(fn, msg, ctx.reload);

  const actions = [], notes = [];
  if (staff && l.status === 'Draft') {
    actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => editLease(ctx, l) }, icon('edit', { size: 18 }), 'Edit draft'));
    actions.push(actionButton({ label: 'Submit for approval', kind: 'primary', onClick: () => run(() => post(`/api/leases/${l.lease_id}/submit`), 'Submitted for approval.') }));
    if (isMgr || iPrepared) actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => cancelDraft(ctx, l) }, 'Cancel draft'));
  }
  if (staff && l.returned) {
    notes.push(alertBox('warn', h('p', null, h('strong', null, 'Returned for changes'), ` by ${l.returned.by || 'a property manager'} on ${fmtDateTime(l.returned.at)}.`),
      l.returned.reason ? h('p', null, `Reason: ${l.returned.reason}`) : null, h('p', null, 'Edit the draft, then submit it again.')));
  }
  if (l.renewal_of) notes.push(alertBox('info', 'This lease is a renewal of ', h('a', { href: `#/leases/${l.renewal_of}` }, `the lease ending ${fmtDate(l.renewal_of_end)}`), '.'));
  if (l.renewal_lease_id) notes.push(alertBox('info', 'Renewal: ', h('a', { href: `#/leases/${l.renewal_lease_id}` }, `${l.renewal_status}, starting ${fmtDate(l.renewal_start)}`), '.'));
  if (l.status === 'Cancelled') notes.push(alertBox('info', `This draft lease was cancelled on ${fmtDateTime(l.cancelled_at)}. It is kept for your records and cannot be changed.`));
  if (l.status === 'Pending Approval' && staff) {
    if (isMgr && !iPrepared) {
      actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => returnLease(ctx, l) }, 'Return for changes'));
      actions.push(actionButton({ label: 'Approve lease', icon: 'check', kind: 'primary', onClick: async () => {
        if (await confirmDialog({ title: 'Approve this lease?', message: 'Once approved, the lease is locked. Changes after that need an approved amendment.', confirmLabel: 'Approve lease' })) await run(() => post(`/api/leases/${l.lease_id}/approve`), 'Lease approved.');
      } }));
    } else if (isMgr) notes.push(alertBox('info', 'You prepared this lease, so a different property manager must approve it.'));
    else notes.push(alertBox('info', 'This lease is waiting for a property manager to approve it.'));
  }
  if (staff && l.status === 'Active') {
    if (l.can_renew) actions.push(actionButton({ label: 'Renew lease', icon: 'plus', kind: 'primary', onClick: () => renewLease(ctx, l) }));
    actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => requestAmendment(ctx, l) }, 'Request amendment'));
    if (isMgr) actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => terminate(ctx, l) }, 'Terminate lease'));
  }
  actions.push(printButton('Print summary'));
  if (!['Draft'].includes(l.status) && l.approved_at) notes.push(alertBox('info', 'This lease is approved and locked. Rent and end date can only change through an approved amendment.'));

  const info = h('div', { class: 'card card-summary' }, h('dl', { class: 'kv' },
    role !== 'Tenant' ? h('div', null, h('dt', null, 'Tenant'), h('dd', null, l.tenant_name)) : null,
    h('div', null, h('dt', null, 'Unit'), h('dd', null, `${l.unit_number}, ${l.building}`)),
    h('div', null, h('dt', null, 'Property'), h('dd', null, l.property)),
    h('div', null, h('dt', null, 'Start date'), h('dd', null, fmtDate(l.start_date))),
    h('div', null, h('dt', null, 'End date'), h('dd', null, `${fmtDate(l.end_date)}${l.status === 'Active' ? ` (${l.days_left} days left)` : ''}`)),
    h('div', null, h('dt', null, 'Monthly rent'), h('dd', null, money(l.monthly_rent))),
    h('div', null, h('dt', null, 'Security deposit'), h('dd', null, money(l.deposit))),
    h('div', null, h('dt', null, 'Rent due day'), h('dd', null, `Day ${l.rent_due_day} of each month`)),
    l.approved_at ? h('div', null, h('dt', null, 'Approved'), h('dd', null, fmtDateTime(l.approved_at))) : null,
    l.terminated_at ? h('div', null, h('dt', null, 'Terminated'), h('dd', null, fmtDateTime(l.terminated_at))) : null),
    textBlock('Reason for termination', l.termination_reason), textBlock('Reason for cancellation', l.cancellation_reason));

  const amendSection = section('Amendments', amendments.length ? dataTable({
    caption: 'Lease amendments',
    columns: [
      { label: 'Requested', render: (a) => fmtDate(a.created_at) },
      { label: 'Change', render: (a) => [a.new_end_date ? `End date → ${fmtDate(a.new_end_date)}` : null, a.new_monthly_rent ? `Rent → ${money(a.new_monthly_rent)}` : null].filter(Boolean).join('; ') },
      { label: 'Reason', key: 'reason' },
      { label: 'Status', render: (a) => statusBadge(a.status) },
      ...(role !== 'Tenant' ? [{ label: 'Decision', render: (a) => (a.status === 'Pending' ? null
        : [a.decided_by_name ? `By ${a.decided_by_name}` : null, a.decision_reason ? `Reason: ${a.decision_reason}` : null].filter(Boolean).join('. ')) }] : []),
      ...(staff ? [{ label: 'Actions', actions: true, align: 'end', render: (a) => {
        if (a.status !== 'Pending') return null;
        const when = fmtDate(a.created_at), mine = String(a.requested_by) === String(ctx.user.id), out = [];
        if (isMgr && !mine) {
          out.push(actionButton({ label: 'Approve', kind: 'primary', size: 'sm', ariaLabel: `Approve amendment requested on ${when}`,
            onClick: () => run(() => post(`/api/amendments/${a.amendment_id}/approve`), 'Amendment approved and applied.') }));
          out.push(h('button', { type: 'button', class: 'btn btn-secondary btn-sm', 'aria-label': `Reject amendment requested on ${when}`, onClick: () => decideAmendment(ctx, a, 'reject') }, 'Reject'));
        }
        if (mine) {
          if (isMgr) out.push(h('span', { class: 'muted' }, 'Needs another approver'));
          out.push(h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': `Cancel amendment requested on ${when}`, onClick: () => decideAmendment(ctx, a, 'cancel') }, 'Cancel request'));
        }
        return out.length ? h('div', { class: 'cell-actions' }, out) : null;
      } }] : []),
    ], rows: amendments }) : h('p', { class: 'muted' }, 'No amendments.'));

  const contractSection = contracts ? section('Contracts and documents',
    staff ? h('div', { class: 'mb-3' }, h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onClick: () => uploadContract(ctx, l) }, icon('plus', { size: 16 }), 'Upload contract')) : null,
    contracts.data.length ? dataTable({
      caption: 'Contract documents',
      columns: [
        { label: 'Title', key: 'title' }, { label: 'Version', render: (c) => `v${c.version_no}` }, { label: 'File', key: 'original_filename' },
        { label: 'Size', align: 'end', render: (c) => kb(c.size_bytes) }, { label: 'Signed', render: (c) => (c.signed_at ? fmtDate(c.signed_at) : 'Not recorded') },
        { label: 'Uploaded', render: (c) => `${fmtDate(c.uploaded_at)} by ${c.uploaded_by_name}` },
        { label: 'Actions', actions: true, align: 'end', render: (c) => h('a', { class: 'btn btn-ghost btn-sm', href: `/api/contracts/${c.contract_id}/download` },
          icon('download', { size: 16 }), 'Download', h('span', { class: 'sr-only' }, ` ${c.title} version ${c.version_no}`)) },
      ], rows: contracts.data }) : h('p', { class: 'muted' }, 'No contract documents yet. Uploaded versions are kept permanently.')) : null;

  return h('div', null,
    pageHeader({ title: `Lease for unit ${l.unit_number}`, description: `${l.property}${role !== 'Tenant' ? ' · ' + l.tenant_name : ''}`, actions, status: statusCell(l),
      back: { href: listHref('/leases'), label: 'Back to leases' },
      breadcrumbs: [{ label: 'Leases', href: listHref('/leases') }, { label: `Unit ${l.unit_number}` }] }),
    notes, info, h('div', { class: 'mt-8' }, amendSection), contractSection ? h('div', { class: 'mt-8' }, contractSection) : null,
    h('div', { class: 'mt-8' }, section('Activity history', historyList(l.history || [], { tenantView: role === 'Tenant', labels: { status: 'Status' },
      emptyText: 'No activity has been recorded for this lease. Leases made before history was added have none.' }))));
}

function editLease(ctx, l) {
  formDialog({ title: 'Edit draft lease', fields: leaseFields, initial: l,
    onSubmit: async (v) => { await put(`/api/leases/${l.lease_id}`, v); toast('Draft updated.'); ctx.reload(); } });
}
function renewLease(ctx, l) {
  formDialog({ title: 'Renew this lease', submitLabel: 'Create renewal draft',
    intro: `Creates a new draft lease for the same tenant and unit, starting after this lease ends on ${fmtDate(l.end_date)}. It then goes through the usual approval.`,
    fields: leaseFields.map((f) => (f.name === 'start_date' ? { ...f, min: addDays(l.end_date, 1) } : f)),
    initial: { ...renewalDates(l), monthly_rent: l.monthly_rent, deposit: l.deposit, rent_due_day: l.rent_due_day },
    onSubmit: async (v) => { const r = await post(`/api/leases/${l.lease_id}/renew`, v); toast('Renewal draft created.'); go(`/leases/${r.data.lease_id}`); } });
}
function returnLease(ctx, l) {
  formDialog({ title: 'Return this lease for changes?', submitLabel: 'Return for changes',
    intro: 'The lease goes back to draft. The person who prepared it can edit it and submit it again.',
    fields: [{ name: 'reason', label: 'What needs to change', type: 'textarea', required: true, maxlength: 1000, hint: 'Shown on the lease to the staff.' }],
    onSubmit: async (v) => { await post(`/api/leases/${l.lease_id}/return`, v); toast('Lease returned for changes.'); ctx.reload(); } });
}
function cancelDraft(ctx, l) {
  formDialog({ title: 'Cancel this draft lease?', submitLabel: 'Cancel draft', danger: true,
    intro: 'The draft is kept for your records but can no longer be edited or submitted. The unit is no longer held by it. This cannot be undone.',
    fields: [{ name: 'reason', label: 'Reason', type: 'textarea', required: true, maxlength: 1000 }],
    onSubmit: async (v) => { await post(`/api/leases/${l.lease_id}/cancel`, v); toast('Draft lease cancelled.'); ctx.reload(); } });
}
function decideAmendment(ctx, a, kind) {
  const reject = kind === 'reject';
  formDialog({ title: reject ? 'Reject this amendment?' : 'Cancel this amendment request?', submitLabel: reject ? 'Reject amendment' : 'Cancel request', danger: true,
    intro: 'The lease does not change. This cannot be undone.',
    fields: [{ name: 'reason', label: 'Reason', type: 'textarea', required: true, maxlength: 1000 }],
    onSubmit: async (v) => { await post(`/api/amendments/${a.amendment_id}/${kind}`, v); toast(reject ? 'Amendment rejected.' : 'Amendment request cancelled.'); ctx.reload(); } });
}
function terminate(ctx, l) {
  formDialog({ title: 'Terminate this lease?', submitLabel: 'Terminate lease', danger: true,
    intro: 'The lease record is kept for your history. The unit becomes vacant. This cannot be undone.'
      + (l.renewal_lease_id ? ` This lease has a renewal (${l.renewal_status.toLowerCase()}) that is not changed: cancel or review it separately.` : ''),
    fields: [{ name: 'reason', label: 'Reason', type: 'textarea', required: true, maxlength: 1000 }],
    onSubmit: async (v) => { await post(`/api/leases/${l.lease_id}/terminate`, v); toast('Lease terminated.'); ctx.reload(); } });
}
function requestAmendment(ctx, l) {
  formDialog({ title: 'Request an amendment', submitLabel: 'Request amendment',
    intro: 'Another property manager must approve it before the change takes effect. Fill in what should change.',
    fields: [
      { name: 'new_end_date', label: 'New end date', type: 'date', hint: `Currently ${fmtDate(l.end_date)}` },
      { name: 'new_monthly_rent', label: 'New monthly rent (PHP)', type: 'number', min: 0, step: '0.01', hint: `Currently ${money(l.monthly_rent)}` },
      { name: 'reason', label: 'Reason', type: 'textarea', required: true, maxlength: 1000 },
    ],
    onSubmit: async (v) => { await post(`/api/leases/${l.lease_id}/amendments`, v); toast('Amendment requested.'); ctx.reload(); } });
}
function uploadContract(ctx, l) {
  formDialog({ title: 'Upload contract', submitLabel: 'Upload', intro: 'Uploading again with the same title creates a new version. Earlier versions are kept.',
    fields: [
      { name: 'title', label: 'Document title', required: true, maxlength: 150, hint: 'For example: Lease agreement' },
      { name: 'signed_at', label: 'Date signed', type: 'date', hint: 'Optional' },
      { name: 'file', label: 'File', type: 'file', required: true, accept: '.pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg', hint: 'PDF, PNG or JPEG, up to 10 MB.' },
    ],
    onSubmit: async (v) => {
      if (v.file.size > MAX_FILE) throw new ApiError(400, 'That file is larger than 10 MB.');
      const fd = new FormData();
      fd.append('title', v.title); if (v.signed_at) fd.append('signed_at', v.signed_at); fd.append('file', v.file);
      await post(`/api/leases/${l.lease_id}/contracts`, fd); toast('Contract uploaded.'); ctx.reload();
    } });
}

export const routes = [
  { path: '/leases', title: 'Leases', roles: READERS, nav: { label: 'Leases', icon: 'file', group: 'leasing' }, render: renderList },
  { path: '/leases/:id', title: 'Lease', roles: READERS, render: renderDetail },
];
