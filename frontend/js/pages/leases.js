import { get, post, put, qs, ApiError } from '../api.js';
import { h, pageHeader, dataTable, pager, statusBadge, emptyState, confirmDialog, formDialog, toast, money, fmtDate, fmtDateTime, nextId, alertBox, section, listHref, rememberList } from '../ui.js';
import { icon } from '../icons.js';
import { go } from '../router.js';

const READERS = ['Tenant', 'Property Owner', 'Property Manager', 'Leasing Officer', 'Accountant'];
const STAFF = ['Property Manager', 'Leasing Officer'];
const STATUSES = ['Draft', 'Pending Approval', 'Active', 'Expired', 'Terminated'];
const MAX_FILE = 10 * 1024 * 1024;

const leaseFields = [
  { name: 'start_date', label: 'Lease start date', type: 'date', required: true },
  { name: 'end_date', label: 'Lease end date', type: 'date', required: true },
  { name: 'monthly_rent', label: 'Monthly rent (PHP)', type: 'number', min: 0, step: '0.01' },
  { name: 'deposit', label: 'Security deposit (PHP)', type: 'number', min: 0, step: '0.01' },
  { name: 'rent_due_day', label: 'Rent due day of the month', type: 'number', min: 1, max: 28, hint: 'Between 1 and 28.' },
];
const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

// ---------------- list ----------------
async function renderList(ctx) {
  rememberList('/leases');
  const q = ctx.query, page = Math.max(1, parseInt(q.page, 10) || 1);
  const showTenant = ctx.user.role !== 'Tenant', staff = STAFF.includes(ctx.user.role);
  const res = await get('/api/leases' + qs({ status: q.status, expiring: q.expiring === 'true' ? 'true' : '', page, limit: 10 }));
  const sid = nextId('st'), eid = nextId('ex');
  const filters = h('form', { class: 'filters', role: 'search', 'aria-label': 'Filter leases' },
    h('div', { class: 'field' }, h('label', { for: sid }, 'Status'),
      h('select', { id: sid, name: 'status', value: q.status || '' }, h('option', { value: '' }, 'All statuses'), STATUSES.map((s) => h('option', { value: s }, s)))),
    h('div', { class: 'check' }, h('input', { id: eid, name: 'expiring', type: 'checkbox', checked: q.expiring === 'true' }), h('label', { for: eid }, 'Expiring soon only')),
    h('div', { class: 'filters-actions' }, h('button', { type: 'submit', class: 'btn btn-primary' }, 'Apply filter'),
      h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => go('/leases') }, 'Reset')));
  filters.addEventListener('submit', (e) => { e.preventDefault(); go('/leases' + qs({ status: filters.status.value, expiring: filters.expiring.checked ? 'true' : '' })); });

  const table = res.data.length ? dataTable({
    caption: 'Leases',
    columns: [
      ...(showTenant ? [{ label: 'Tenant', key: 'tenant_name' }] : []),
      { label: 'Unit', render: (l) => h('a', { href: `#/leases/${l.lease_id}` }, `Unit ${l.unit_number}`) },
      { label: 'Property', render: (l) => `${l.property}, ${l.building}` },
      { label: 'Term', render: (l) => `${fmtDate(l.start_date)} – ${fmtDate(l.end_date)}` },
      { label: 'Monthly rent', align: 'end', render: (l) => money(l.monthly_rent) },
      { label: 'Status', render: (l) => statusBadge(l.status) },
      { label: 'Time left', render: (l) => (l.status === 'Active' ? `${l.days_left} days` : null) },
    ], rows: res.data })
    : emptyState({ title: 'No leases found', text: q.status || q.expiring ? 'Try different filters.' : 'Leases will appear here once they are created.' });
  return h('div', null,
    pageHeader({ title: 'Leases', description: showTenant ? 'Lease agreements on the properties you can see.' : 'Your lease agreements.',
      actions: staff ? [h('button', { type: 'button', class: 'btn btn-primary', onClick: () => newLease(ctx) }, icon('plus', { size: 18 }), 'New lease')] : [] }),
    filters, table, pager({ page, limit: res.limit, total: res.total, onPage: (n) => go('/leases' + qs({ ...q, page: n })) }));
}

async function newLease(ctx) {
  let tenants, units;
  try { [tenants, units] = await Promise.all([get('/api/tenants?limit=50'), get('/api/units?status=Vacant&limit=50')]); }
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
  const run = async (fn, msg) => { try { await fn(); toast(msg); ctx.reload(); } catch (e) { toast(e.message, 'error'); } };

  const actions = [], notes = [];
  if (staff && l.status === 'Draft') {
    actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => editLease(ctx, l) }, icon('edit', { size: 18 }), 'Edit draft'));
    actions.push(h('button', { type: 'button', class: 'btn btn-primary', onClick: () => run(() => post(`/api/leases/${l.lease_id}/submit`), 'Submitted for approval.') }, 'Submit for approval'));
  }
  if (l.status === 'Pending Approval' && staff) {
    if (isMgr && !iPrepared) actions.push(h('button', { type: 'button', class: 'btn btn-primary', onClick: async () => {
      if (await confirmDialog({ title: 'Approve this lease?', message: 'Once approved, the lease is locked. Changes after that need an approved amendment.', confirmLabel: 'Approve lease' })) run(() => post(`/api/leases/${l.lease_id}/approve`), 'Lease approved.');
    } }, icon('check', { size: 18 }), 'Approve lease'));
    else if (isMgr) notes.push(alertBox('info', 'You prepared this lease, so a different property manager must approve it.'));
    else notes.push(alertBox('info', 'This lease is waiting for a property manager to approve it.'));
  }
  if (staff && l.status === 'Active') {
    actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => requestAmendment(ctx, l) }, 'Request amendment'));
    if (isMgr) actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => terminate(ctx, l) }, 'Terminate lease'));
  }
  if (!['Draft'].includes(l.status) && l.approved_at) notes.push(alertBox('info', 'This lease is approved and locked. Rent and end date can only change through an approved amendment.'));

  const info = h('div', { class: 'card' }, h('dl', { class: 'kv' },
    h('div', null, h('dt', null, 'Status'), h('dd', null, statusBadge(l.status))),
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
    l.termination_reason ? h('p', { style: 'margin-top:1rem' }, h('strong', null, 'Reason: '), l.termination_reason) : null);

  const amendSection = section('Amendments', amendments.length ? dataTable({
    caption: 'Lease amendments',
    columns: [
      { label: 'Requested', render: (a) => fmtDate(a.created_at) },
      { label: 'Change', render: (a) => [a.new_end_date ? `End date → ${fmtDate(a.new_end_date)}` : null, a.new_monthly_rent ? `Rent → ${money(a.new_monthly_rent)}` : null].filter(Boolean).join('; ') },
      { label: 'Reason', key: 'reason' },
      { label: 'Status', render: (a) => (a.approved_at ? statusBadge('Approved') : statusBadge('Pending')) },
      ...(isMgr ? [{ label: 'Actions', actions: true, align: 'end', render: (a) => {
        if (a.approved_at) return null;
        if (String(a.requested_by) === String(ctx.user.id)) return h('span', { class: 'muted' }, 'Needs another approver');
        return h('button', { type: 'button', class: 'btn btn-primary btn-sm', 'aria-label': `Approve amendment requested on ${fmtDate(a.created_at)}`,
          onClick: () => run(() => post(`/api/amendments/${a.amendment_id}/approve`), 'Amendment approved and applied.') }, 'Approve');
      } }] : []),
    ], rows: amendments }) : h('p', { class: 'muted' }, 'No amendments.'));

  const contractSection = contracts ? section('Contracts and documents',
    staff ? h('div', { style: 'margin-bottom:.75rem' }, h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onClick: () => uploadContract(ctx, l) }, icon('plus', { size: 16 }), 'Upload contract')) : null,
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
    pageHeader({ title: `Lease for unit ${l.unit_number}`, description: `${l.property}${role !== 'Tenant' ? ' · ' + l.tenant_name : ''}`, actions,
      back: { href: listHref('/leases'), label: 'Back to leases' },
      breadcrumbs: [{ label: 'Leases', href: listHref('/leases') }, { label: `Unit ${l.unit_number}` }] }),
    notes, info, h('div', { style: 'margin-top:2rem' }, amendSection), contractSection);
}

function editLease(ctx, l) {
  formDialog({ title: 'Edit draft lease', fields: leaseFields, initial: l,
    onSubmit: async (v) => { await put(`/api/leases/${l.lease_id}`, v); toast('Draft updated.'); ctx.reload(); } });
}
function terminate(ctx, l) {
  formDialog({ title: 'Terminate this lease?', submitLabel: 'Terminate lease', danger: true,
    intro: 'The lease record is kept for your history. The unit becomes vacant. This cannot be undone.',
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
  { path: '/leases', title: 'Leases', roles: READERS, nav: { label: 'Leases', icon: 'file' }, render: renderList },
  { path: '/leases/:id', title: 'Lease', roles: READERS, render: renderDetail },
];
