import { get, post, put, qs, ApiError, getAll } from '../api.js';
import { h, pageHeader, dataTable, pager, statusBadge, confirmDialog, formDialog, toast, fmtDate, fmtDateTime, alertBox, section, timeline, listHref, rememberList,
  historyList, textBlock, actionButton, runAction, opts, filterBar, isFiltered, resultsCount, listEmpty } from '../ui.js';
import { icon } from '../icons.js';
import { go } from '../router.js';

const ROLES = ['Tenant', 'Property Manager', 'Maintenance Staff'];
const CATEGORIES = ['Plumbing', 'Electrical', 'Appliance', 'Structural', 'Pest', 'Other'];
const PRIORITIES = ['Low', 'Normal', 'High', 'Urgent'];
const STATUSES = ['Pending', 'Assigned', 'In Progress', 'Completed', 'Cancelled'];
const OPEN = ['Pending', 'Assigned', 'In Progress'];
const FIELD_LABELS = { title: 'Title', category: 'Category', description: 'Description', priority: 'Priority', reported_urgency: 'Urgency', status: 'Status', assigned_to: 'Assigned to' };

// ---------------- list ----------------
async function renderList(ctx) {
  rememberList('/maintenance');
  const q = ctx.query, page = Math.max(1, parseInt(q.page, 10) || 1), role = ctx.user.role;
  const isMgr = role === 'Property Manager', isTenant = role === 'Tenant', isStaff = role === 'Maintenance Staff';
  const [res, units] = await Promise.all([
    get('/api/maintenance' + qs({ search: q.search, status: q.status, priority: q.priority, open: q.open === 'true' ? 'true' : '', unitId: isMgr ? q.unitId : undefined, page, limit: 10 })),
    isMgr ? getAll('/api/units').then((r) => r.data, () => []) : Promise.resolve([]),     // a failed picklist only hides the filter
  ]);
  const filters = filterBar({ label: 'Filter maintenance requests', path: '/maintenance', query: q, fields: [
    { name: 'search', label: 'Search', kind: 'search', placeholder: isTenant ? 'Title or unit' : 'Title, tenant, unit or property' },
    ...(units.length ? [{ name: 'unitId', label: 'Unit', kind: 'select', allLabel: 'All units',
      options: units.map((u) => ({ value: String(u.unit_id), label: `${u.property}, ${u.building}, unit ${u.unit_number}` })) }] : []),
    { name: 'status', label: 'Status', kind: 'select', allLabel: 'All statuses', options: STATUSES },
    { name: 'priority', label: 'Priority', kind: 'select', allLabel: 'All priorities', options: PRIORITIES },
    { name: 'open', label: 'Open requests only', kind: 'check' },
  ] });

  const canCreate = isTenant || isMgr;
  const filtered = isFiltered(q, ['search', 'status', 'priority', 'open', ...(isMgr ? ['unitId'] : [])]), noun = isStaff ? ['job', 'jobs'] : ['request', 'requests'];
  const table = res.data.length ? dataTable({
    caption: 'Maintenance requests',
    columns: [
      { label: 'Request', render: (m) => h('span', null, h('a', { href: `#/maintenance/${m.request_id}` }, m.title), h('div', { class: 'muted' }, m.category)) },
      ...(isTenant ? [] : [{ label: 'Requested by', key: 'submitted_by_name' }]),
      { label: 'Location', render: (m) => h('span', null, `Unit ${m.unit_number} · ${m.building}`, h('div', { class: 'muted' }, m.property)) },
      { label: 'Priority', render: (m) => h('span', null, statusBadge(m.priority),
          !isTenant && m.reported_urgency && m.reported_urgency !== m.priority ? h('div', { class: 'muted' }, `Tenant says: ${m.reported_urgency}`) : null) },
      { label: 'Status', render: (m) => statusBadge(m.status) },
      ...(isStaff ? [] : [{ label: 'Assigned to', render: (m) => m.assigned_to_name || 'Not assigned' }]),
      { label: 'Reported', render: (m) => fmtDate(m.created_at) },
      { label: 'Actions', actions: true, align: 'end', render: (m) => h('div', { class: 'cell-actions' },
        h('a', { class: 'btn btn-ghost btn-sm', href: `#/maintenance/${m.request_id}`, 'aria-label': `View request ${m.title}` }, 'View'),
        m.can_edit ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': `Edit request ${m.title}`, onClick: () => editRequest(ctx, m) }, 'Edit') : null,
        isMgr && OPEN.includes(m.status) ? actionButton({ label: m.assigned_to ? 'Reassign' : 'Assign', kind: 'ghost', size: 'sm', ariaLabel: `${m.assigned_to ? 'Reassign' : 'Assign'} request ${m.title}`, onClick: () => assign(ctx, m) }) : null) },
    ], rows: res.data })
    : listEmpty({ filtered, total: res.total, path: '/maintenance', query: q, noun,
        title: isStaff ? 'No jobs yet' : 'No maintenance requests yet',
        text: isStaff ? 'Jobs assigned to you will appear here.' : isTenant ? 'You have not reported any problems.' : 'Nothing has been reported on your properties.',
        action: canCreate ? actionButton({ label: 'Report a problem', kind: 'primary', onClick: () => newRequest(ctx) }) : null });
  return h('div', null,
    pageHeader({ title: 'Maintenance', description: isTenant ? 'Problems you have reported.' : isStaff ? 'Jobs assigned to you.' : 'Requests on your properties.',
      actions: canCreate ? [actionButton({ label: isTenant ? 'Report a problem' : 'New request', icon: 'plus', kind: 'primary', onClick: () => newRequest(ctx) })] : [] }),
    filters, resultsCount({ total: res.total, page, limit: res.limit, filtered, noun }),
    table, pager({ page, limit: res.limit, total: res.total, onPage: (n) => go('/maintenance' + qs({ ...q, page: n })) }));
}

async function newRequest(ctx) {
  const tenant = ctx.user.role === 'Tenant';
  let options;
  try {
    if (tenant) {
      const r = await getAll('/api/leases?status=Active'); const seen = new Set();
      options = r.data.filter((l) => !seen.has(l.unit_id) && seen.add(l.unit_id)).map((l) => ({ value: l.unit_id, label: `Unit ${l.unit_number}, ${l.property}` }));
    } else {
      const r = await getAll('/api/units');
      options = r.data.map((u) => ({ value: u.unit_id, label: `${u.property}, ${u.building}, unit ${u.unit_number}` }));
    }
  } catch (e) { toast(e.message, 'error'); return; }
  if (!options.length) { toast(tenant ? 'You can report problems once you have an active lease.' : 'There are no units to report on.', 'error'); return; }
  formDialog({
    title: tenant ? 'Report a problem' : 'New maintenance request', submitLabel: 'Send request',
    fields: [
      { name: 'unit_id', label: 'Unit', type: 'select', required: true, options, placeholder: options.length > 1 ? 'Choose a unit' : undefined },
      { name: 'title', label: 'Short title', required: true, minlength: 3, maxlength: 150, hint: 'For example: Kitchen sink is leaking. At least 3 characters.' },
      { name: 'category', label: 'Category', type: 'select', required: true, options: opts(CATEGORIES) },
      tenant
        ? { name: 'reported_urgency', label: 'How urgent does it feel to you?', type: 'select', options: opts(PRIORITIES), hint: 'The property manager decides the final priority. Choose Urgent only for leaks, no power, or safety problems.' }
        : { name: 'priority', label: 'Priority', type: 'select', options: opts(PRIORITIES) },
      { name: 'description', label: 'What is wrong?', type: 'textarea', required: true, maxlength: 2000 },
    ],
    initial: { reported_urgency: 'Normal', priority: 'Normal', unit_id: options.length === 1 ? options[0].value : '' },
    onSubmit: async (v) => { const r = await post('/api/maintenance', v); toast('Request sent.'); go(`/maintenance/${r.data.request_id}`); },
  });
}

// Edit the details of a request. The server decides who may do this; the screen only shows the right fields.
function editRequest(ctx, m) {
  const mgr = ctx.user.role === 'Property Manager', started = m.status === 'In Progress';
  const fields = [
    { name: 'title', label: 'Short title', required: true, minlength: 3, maxlength: 150, hint: 'At least 3 characters.' },
    { name: 'category', label: 'Category', type: 'select', required: true, options: opts(CATEGORIES) },
    mgr
      ? { name: 'priority', label: 'Priority', type: 'select', options: opts(PRIORITIES), hint: 'Priority changes are always recorded in the history.' }
      : { name: 'reported_urgency', label: 'How urgent does it feel to you?', type: 'select', options: opts(PRIORITIES), hint: 'The property manager decides the final priority.' },
    { name: 'description', label: 'Description', type: 'textarea', required: true, maxlength: 2000 },
    ...(mgr ? [{ name: 'reason', label: started ? 'Reason for the change' : 'Reason (optional)', type: 'textarea', maxlength: 500,
      hint: started ? 'Required if you change the title, category or description, because the work has already started.' : 'Shown in the history for staff.' }] : []),
  ];
  formDialog({
    title: 'Edit request', submitLabel: 'Save changes',
    intro: mgr ? (started ? 'The work has started. Every change is recorded in the history.' : 'Every change is recorded in the history. The tenant is told that the request was updated.')
      : 'You can edit your request until the maintenance team picks it up.',
    fields,
    initial: { title: m.title, category: m.category, priority: m.priority, reported_urgency: m.reported_urgency || 'Normal', description: m.description, reason: '' },
    onSubmit: async (v) => {
      if (mgr && started && !v.reason && (v.title !== m.title.trim() || v.category !== m.category || v.description !== m.description.trim())) {
        throw new ApiError(400, 'Give a reason for changing the title, category or description, because the work has already started.');
      }
      const body = { title: v.title, category: v.category, description: v.description };
      if (mgr) { body.priority = v.priority; if (v.reason) body.reason = v.reason; } else body.reported_urgency = v.reported_urgency;
      await put(`/api/maintenance/${m.request_id}`, body);
      toast('Request updated.'); ctx.reload();
    },
  });
}

// ---------------- detail ----------------
async function renderDetail(ctx) {
  const { data: m } = await get(`/api/maintenance/${ctx.params.id}`);
  const role = ctx.user.role, isMgr = role === 'Property Manager', isStaff = role === 'Maintenance Staff', isTenant = role === 'Tenant', open = OPEN.includes(m.status);
  ctx.setTitle(m.title);
  const status = (to, note, msg) => runAction(() => post(`/api/maintenance/${m.request_id}/status`, { status: to, note }), msg, ctx.reload);

  const actions = [];
  if (m.can_edit) actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => editRequest(ctx, m) }, icon('edit', { size: 18 }), 'Edit request'));
  if (isMgr && open) actions.push(actionButton({ label: m.assigned_to ? 'Reassign' : 'Assign to staff', kind: 'primary', onClick: () => assign(ctx, m) }));
  if (isStaff && m.status === 'Assigned') actions.push(actionButton({ label: 'Start work', kind: 'primary', onClick: () => status('In Progress', undefined, 'Work started.') }));
  if (isStaff && m.status === 'In Progress') actions.push(h('button', { type: 'button', class: 'btn btn-primary', onClick: () => finish(ctx, m) }, icon('check', { size: 18 }), 'Mark completed'));
  if ((isMgr || isStaff) && open) actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => addNote(ctx, m) }, 'Add note'));
  if (isMgr && open) {
    const needReason = m.status !== 'Pending';
    actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => formDialog({ title: 'Cancel this request?', submitLabel: 'Cancel request', danger: true,
      intro: needReason ? 'The request has already been assigned, so a reason is required. The assigned staff member and the tenant are told.' : null,
      fields: [{ name: 'note', label: needReason ? 'Reason' : 'Reason (optional)', type: 'textarea', required: needReason, maxlength: 2000 }],
      onSubmit: async (v) => { await post(`/api/maintenance/${m.request_id}/status`, { status: 'Cancelled', note: v.note }); toast('Request cancelled.'); ctx.reload(); } }) }, 'Cancel request'));
  }
  if (isTenant && m.status === 'Pending') actions.push(actionButton({ label: 'Cancel request', onClick: async () => {
    if (await confirmDialog({ title: 'Cancel this request?', message: 'The maintenance team will no longer see it.', confirmLabel: 'Cancel request', danger: true })) await status('Cancelled', undefined, 'Request cancelled.');
  } }));

  const info = h('div', { class: 'card card-summary' }, h('dl', { class: 'kv' },
    h('div', null, h('dt', null, 'Priority'), h('dd', null, statusBadge(m.priority))),
    h('div', null, h('dt', null, isTenant ? 'Your urgency' : 'Urgency from the tenant'), h('dd', null, m.reported_urgency || '—')),
    h('div', null, h('dt', null, 'Category'), h('dd', null, m.category)),
    isTenant ? null : h('div', null, h('dt', null, 'Requested by'), h('dd', null, m.submitted_by_name)),
    h('div', null, h('dt', null, 'Property'), h('dd', null, m.property)),
    h('div', null, h('dt', null, 'Building'), h('dd', null, m.building)),
    h('div', null, h('dt', null, 'Unit'), h('dd', null, m.unit_number)),
    h('div', null, h('dt', null, 'Reported'), h('dd', null, fmtDateTime(m.created_at))),
    h('div', null, h('dt', null, 'Assigned to'), h('dd', null, m.assigned_to_name || 'Not assigned yet')),
    m.completed_at ? h('div', null, h('dt', null, 'Completed'), h('dd', null, fmtDateTime(m.completed_at))) : null),
    textBlock('Description', m.description));

  return h('div', null,
    pageHeader({ title: m.title, description: `${m.category} · unit ${m.unit_number}, ${m.property}`, actions, status: statusBadge(m.status),
      back: { href: listHref('/maintenance'), label: 'Back to maintenance' },
      breadcrumbs: [{ label: 'Maintenance', href: listHref('/maintenance') }, { label: m.title }] }),
    isTenant && m.status === 'Pending' ? alertBox('info', 'Your request is waiting to be assigned to a maintenance team member. You can still edit or cancel it until then.') : null,
    info,
    m.notes ? h('div', { class: 'mt-8' }, section('Work notes', timeline(m.notes.map((n) => ({ author: n.author, time: n.created_at, body: n.body })), 'No notes yet.'))) : null,
    h('div', { class: 'mt-8' }, section('Activity history', historyList(m.history || [], { tenantView: isTenant, labels: FIELD_LABELS,
      emptyText: 'No activity has been recorded for this request yet. Requests made before history was added have none.' }))));
}

async function assign(ctx, m) {
  let staff;
  try { staff = (await get('/api/maintenance/staff' + qs({ propertyId: m.property_id }))).data; } catch (e) { toast(e.message, 'error'); return; }
  if (!staff.length) { toast(`No maintenance staff are assigned to ${m.property}. Ask the Administrator to assign maintenance staff to this property.`, 'error'); return; }
  formDialog({
    title: m.assigned_to ? 'Reassign request' : 'Assign request', submitLabel: 'Assign',
    intro: m.status === 'In Progress' ? 'The work has already started, so the request stays In Progress with the new person.' : null,
    fields: [
      { name: 'staff_user_id', label: 'Maintenance staff member', type: 'select', required: true, placeholder: 'Choose a person',
        options: staff.map((s) => ({ value: s.user_id, label: `${s.full_name} (${s.open_jobs} open job${s.open_jobs === 1 ? '' : 's'})` })) },
      { name: 'notes', label: 'Instructions (optional)', type: 'textarea', maxlength: 1000 },
    ],
    initial: { staff_user_id: m.assigned_to || '' },
    onSubmit: async (v) => { await post(`/api/maintenance/${m.request_id}/assign`, v); toast('Request assigned.'); ctx.reload(); },
  });
}
function finish(ctx, m) {
  formDialog({ title: 'Mark as completed?', submitLabel: 'Mark completed', intro: 'The tenant is told the work is done. You cannot change it afterwards.',
    fields: [{ name: 'note', label: 'What was done? (optional)', type: 'textarea', maxlength: 2000 }],
    onSubmit: async (v) => { await post(`/api/maintenance/${m.request_id}/status`, { status: 'Completed', note: v.note }); toast('Marked as completed.'); ctx.reload(); } });
}
function addNote(ctx, m) {
  formDialog({ title: 'Add a work note', submitLabel: 'Add note', intro: 'Notes are internal. The tenant does not see them.',
    fields: [{ name: 'body', label: 'Note', type: 'textarea', required: true, maxlength: 2000 }],
    onSubmit: async (v) => { await post(`/api/maintenance/${m.request_id}/notes`, v); toast('Note added.'); ctx.reload(); } });
}

export const routes = [
  { path: '/maintenance', title: 'Maintenance', roles: ROLES, nav: { label: 'Maintenance', icon: 'wrench', group: 'operations' }, render: renderList },
  { path: '/maintenance/:id', title: 'Maintenance request', roles: ROLES, render: renderDetail },
];
