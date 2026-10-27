import { get, post, qs } from '../api.js';
import { h, pageHeader, dataTable, pager, statusBadge, emptyState, confirmDialog, formDialog, toast, fmtDate, fmtDateTime, nextId, alertBox, section, timeline } from '../ui.js';
import { icon } from '../icons.js';
import { go } from '../router.js';

const ROLES = ['Tenant', 'Property Manager', 'Maintenance Staff'];
const CATEGORIES = ['Plumbing', 'Electrical', 'Appliance', 'Structural', 'Pest', 'Other'];
const PRIORITIES = ['Low', 'Normal', 'High', 'Urgent'];
const STATUSES = ['Pending', 'Assigned', 'In Progress', 'Completed', 'Cancelled'];
const OPEN = ['Pending', 'Assigned', 'In Progress'];
const opts = (list) => list.map((v) => ({ value: v, label: v }));

// ---------------- list ----------------
async function renderList(ctx) {
  const q = ctx.query, page = Math.max(1, parseInt(q.page, 10) || 1), role = ctx.user.role;
  const res = await get('/api/maintenance' + qs({ status: q.status, priority: q.priority, open: q.open === 'true' ? 'true' : '', page, limit: 10 }));
  const a = nextId('s'), b = nextId('p'), c = nextId('o');
  const filters = h('form', { class: 'filters', role: 'search', 'aria-label': 'Filter maintenance requests' },
    h('div', { class: 'field' }, h('label', { for: a }, 'Status'), h('select', { id: a, name: 'status', value: q.status || '' }, h('option', { value: '' }, 'All statuses'), STATUSES.map((s) => h('option', { value: s }, s)))),
    h('div', { class: 'field' }, h('label', { for: b }, 'Priority'), h('select', { id: b, name: 'priority', value: q.priority || '' }, h('option', { value: '' }, 'All priorities'), PRIORITIES.map((s) => h('option', { value: s }, s)))),
    h('div', { class: 'check' }, h('input', { id: c, name: 'open', type: 'checkbox', checked: q.open === 'true' }), h('label', { for: c }, 'Open requests only')),
    h('div', { class: 'filters-actions' }, h('button', { type: 'submit', class: 'btn btn-primary' }, 'Apply filter'), h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => go('/maintenance') }, 'Reset')));
  filters.addEventListener('submit', (e) => { e.preventDefault(); go('/maintenance' + qs({ status: filters.status.value, priority: filters.priority.value, open: filters.open.checked ? 'true' : '' })); });

  const canCreate = role === 'Tenant' || role === 'Property Manager';
  const table = res.data.length ? dataTable({
    caption: 'Maintenance requests',
    columns: [
      { label: 'Request', render: (m) => h('a', { href: `#/maintenance/${m.request_id}` }, `${m.category} · unit ${m.unit_number}`) },
      { label: 'Property', render: (m) => `${m.property}, ${m.building}` },
      { label: 'Priority', render: (m) => statusBadge(m.priority) }, { label: 'Status', render: (m) => statusBadge(m.status) },
      ...(role === 'Maintenance Staff' ? [] : [{ label: 'Assigned to', render: (m) => m.assigned_to_name || 'Not assigned' }]),
      { label: 'Reported', render: (m) => fmtDate(m.created_at) },
    ], rows: res.data })
    : emptyState({ title: 'No maintenance requests', text: q.status || q.priority || q.open ? 'Try different filters.' : role === 'Maintenance Staff' ? 'Jobs assigned to you will appear here.' : 'Nothing has been reported.',
        action: canCreate && !q.status ? h('button', { type: 'button', class: 'btn btn-primary', onClick: () => newRequest(ctx) }, 'Report a problem') : null });
  return h('div', null,
    pageHeader({ title: 'Maintenance', description: role === 'Tenant' ? 'Problems you have reported.' : role === 'Maintenance Staff' ? 'Jobs assigned to you.' : 'Requests on your properties.',
      actions: canCreate ? [h('button', { type: 'button', class: 'btn btn-primary', onClick: () => newRequest(ctx) }, icon('plus', { size: 18 }), role === 'Tenant' ? 'Report a problem' : 'New request')] : [] }),
    filters, table, pager({ page, limit: res.limit, total: res.total, onPage: (n) => go('/maintenance' + qs({ ...q, page: n })) }));
}

async function newRequest(ctx) {
  const tenant = ctx.user.role === 'Tenant';
  let options;
  try {
    if (tenant) {
      const r = await get('/api/leases?status=Active&limit=50'); const seen = new Set();
      options = r.data.filter((l) => !seen.has(l.unit_id) && seen.add(l.unit_id)).map((l) => ({ value: l.unit_id, label: `Unit ${l.unit_number}, ${l.property}` }));
    } else {
      const r = await get('/api/units?limit=50');
      options = r.data.map((u) => ({ value: u.unit_id, label: `${u.property}, ${u.building}, unit ${u.unit_number}` }));
    }
  } catch (e) { toast(e.message, 'error'); return; }
  if (!options.length) { toast(tenant ? 'You can report problems once you have an active lease.' : 'There are no units to report on.', 'error'); return; }
  formDialog({
    title: tenant ? 'Report a problem' : 'New maintenance request', submitLabel: 'Send request',
    fields: [
      { name: 'unit_id', label: 'Unit', type: 'select', required: true, options, placeholder: options.length > 1 ? 'Choose a unit' : undefined },
      { name: 'category', label: 'Category', type: 'select', required: true, options: opts(CATEGORIES) },
      { name: 'priority', label: 'How urgent is it?', type: 'select', options: opts(PRIORITIES), hint: 'Use Urgent only for leaks, no power, or safety problems.' },
      { name: 'description', label: 'What is wrong?', type: 'textarea', required: true, maxlength: 2000 },
    ],
    initial: { priority: 'Normal', unit_id: options.length === 1 ? options[0].value : '' },
    onSubmit: async (v) => { const r = await post('/api/maintenance', v); toast('Request sent.'); go(`/maintenance/${r.data.request_id}`); },
  });
}

// ---------------- detail ----------------
async function renderDetail(ctx) {
  const { data: m } = await get(`/api/maintenance/${ctx.params.id}`);
  const role = ctx.user.role, isMgr = role === 'Property Manager', isStaff = role === 'Maintenance Staff', open = OPEN.includes(m.status);
  ctx.setTitle(`${m.category} request, unit ${m.unit_number}`);
  const status = async (to, note, msg) => { try { await post(`/api/maintenance/${m.request_id}/status`, { status: to, note }); toast(msg); ctx.reload(); } catch (e) { toast(e.message, 'error'); } };

  const actions = [];
  if (isMgr && open) actions.push(h('button', { type: 'button', class: 'btn btn-primary', onClick: () => assign(ctx, m) }, m.assigned_to ? 'Reassign' : 'Assign to staff'));
  if (isStaff && m.status === 'Assigned') actions.push(h('button', { type: 'button', class: 'btn btn-primary', onClick: () => status('In Progress', undefined, 'Work started.') }, 'Start work'));
  if (isStaff && m.status === 'In Progress') actions.push(h('button', { type: 'button', class: 'btn btn-primary', onClick: () => finish(ctx, m) }, icon('check', { size: 18 }), 'Mark completed'));
  if ((isMgr || isStaff) && open) actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => addNote(ctx, m) }, 'Add note'));
  if (isMgr && open) actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => formDialog({ title: 'Cancel this request?', submitLabel: 'Cancel request', danger: true,
    fields: [{ name: 'note', label: 'Reason (optional)', type: 'textarea', maxlength: 2000 }], onSubmit: async (v) => { await post(`/api/maintenance/${m.request_id}/status`, { status: 'Cancelled', note: v.note }); toast('Request cancelled.'); ctx.reload(); } }) }, 'Cancel request'));
  if (role === 'Tenant' && m.status === 'Pending') actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: async () => {
    if (await confirmDialog({ title: 'Cancel this request?', message: 'The maintenance team will no longer see it.', confirmLabel: 'Cancel request', danger: true })) status('Cancelled', undefined, 'Request cancelled.');
  } }, 'Cancel request'));

  const info = h('div', { class: 'card' }, h('dl', { class: 'kv' },
    h('div', null, h('dt', null, 'Status'), h('dd', null, statusBadge(m.status))), h('div', null, h('dt', null, 'Priority'), h('dd', null, statusBadge(m.priority))),
    h('div', null, h('dt', null, 'Category'), h('dd', null, m.category)), h('div', null, h('dt', null, 'Unit'), h('dd', null, `${m.unit_number}, ${m.building}, ${m.property}`)),
    h('div', null, h('dt', null, 'Reported'), h('dd', null, `${fmtDateTime(m.created_at)}${role === 'Tenant' ? '' : ' by ' + m.submitted_by_name}`)),
    h('div', null, h('dt', null, 'Assigned to'), h('dd', null, m.assigned_to_name || 'Not assigned yet')),
    m.completed_at ? h('div', null, h('dt', null, 'Completed'), h('dd', null, fmtDateTime(m.completed_at))) : null),
    h('h2', { class: 'section-title', style: 'margin-top:1.25rem' }, 'Description'), h('p', null, m.description));

  return h('div', null,
    pageHeader({ title: `${m.category} request, unit ${m.unit_number}`, description: m.property, actions,
      breadcrumbs: [{ label: 'Maintenance', href: '#/maintenance' }, { label: `Unit ${m.unit_number}` }] }),
    role === 'Tenant' && m.status === 'Pending' ? alertBox('info', 'Your request is waiting to be assigned to a maintenance team member.') : null,
    info,
    m.notes ? h('div', { style: 'margin-top:2rem' }, section('Work notes', timeline(m.notes.map((n) => ({ author: n.author, time: n.created_at, body: n.body })), 'No notes yet.'))) : null);
}

async function assign(ctx, m) {
  let staff;
  try { staff = (await get('/api/maintenance/staff')).data; } catch (e) { toast(e.message, 'error'); return; }
  if (!staff.length) { toast('There are no active maintenance staff to assign.', 'error'); return; }
  formDialog({
    title: m.assigned_to ? 'Reassign request' : 'Assign request', submitLabel: 'Assign',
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
  { path: '/maintenance', title: 'Maintenance', roles: ROLES, nav: { label: 'Maintenance', icon: 'wrench' }, render: renderList },
  { path: '/maintenance/:id', title: 'Maintenance request', roles: ROLES, render: renderDetail },
];
