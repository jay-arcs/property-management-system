import { get, post, qs } from '../api.js';
import { h, pageHeader, dataTable, pager, statusBadge, emptyState, formDialog, toast, fmtDate, fmtDateTime, nextId, alertBox, section, timeline } from '../ui.js';
import { icon } from '../icons.js';
import { go } from '../router.js';

const ROLES = ['Tenant', 'Property Manager', 'Leasing Officer'];
const CATEGORIES = ['Noise', 'Neighbor', 'Facilities', 'Billing', 'Staff', 'Other'];
const STATUSES = ['Open', 'Under Review', 'Resolved', 'Closed'];
const CLOSED = ['Resolved', 'Closed'];
const opts = (list) => list.map((v) => ({ value: v, label: v }));

async function renderList(ctx) {
  const q = ctx.query, page = Math.max(1, parseInt(q.page, 10) || 1), tenant = ctx.user.role === 'Tenant';
  const res = await get('/api/complaints' + qs({ status: q.status, page, limit: 10 }));
  const sid = nextId('s');
  const filters = h('form', { class: 'filters', role: 'search', 'aria-label': 'Filter complaints' },
    h('div', { class: 'field' }, h('label', { for: sid }, 'Status'), h('select', { id: sid, name: 'status', value: q.status || '' }, h('option', { value: '' }, 'All statuses'), STATUSES.map((s) => h('option', { value: s }, s)))),
    h('div', { class: 'filters-actions' }, h('button', { type: 'submit', class: 'btn btn-primary' }, 'Apply filter'), h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => go('/complaints') }, 'Reset')));
  filters.addEventListener('submit', (e) => { e.preventDefault(); go('/complaints' + qs({ status: filters.status.value })); });
  const table = res.data.length ? dataTable({
    caption: 'Complaints',
    columns: [
      { label: 'Complaint', render: (c) => h('a', { href: `#/complaints/${c.complaint_id}` }, `${c.category} · unit ${c.unit_number}`) },
      ...(tenant ? [] : [{ label: 'Tenant', key: 'tenant_name' }]),
      { label: 'Property', key: 'property' }, { label: 'Status', render: (c) => statusBadge(c.status) },
      { label: 'Assigned to', render: (c) => c.assigned_to_name || 'Not assigned' }, { label: 'Filed', render: (c) => fmtDate(c.created_at) },
    ], rows: res.data })
    : emptyState({ title: 'No complaints', text: q.status ? 'Try a different status.' : tenant ? 'You have not filed any complaints.' : 'No complaints have been filed.' });
  return h('div', null,
    pageHeader({ title: 'Complaints', description: tenant ? 'Complaints you have filed and the responses to them.' : 'Review, respond to and resolve tenant complaints.',
      actions: tenant ? [h('button', { type: 'button', class: 'btn btn-primary', onClick: () => file(ctx) }, icon('plus', { size: 18 }), 'File a complaint')] : [] }),
    filters, table, pager({ page, limit: res.limit, total: res.total, onPage: (n) => go('/complaints' + qs({ ...q, page: n })) }));
}

async function file(ctx) {
  let leases;
  try { leases = (await get('/api/leases?status=Active&limit=50')).data; } catch (e) { toast(e.message, 'error'); return; }
  if (!leases.length) { toast('Only tenants with an active lease can file complaints.', 'error'); return; }
  const seen = new Set();
  const units = leases.filter((l) => !seen.has(l.unit_id) && seen.add(l.unit_id)).map((l) => ({ value: l.unit_id, label: `Unit ${l.unit_number}, ${l.property}` }));
  formDialog({
    title: 'File a complaint', submitLabel: 'Send complaint', intro: 'Your complaint goes to the property management team. You can follow the response here.',
    fields: [
      ...(units.length > 1 ? [{ name: 'unit_id', label: 'Which unit is this about?', type: 'select', required: true, placeholder: 'Choose a unit', options: units }] : []),
      { name: 'category', label: 'Category', type: 'select', required: true, options: opts(CATEGORIES) },
      { name: 'description', label: 'What happened?', type: 'textarea', required: true, maxlength: 2000 },
    ],
    onSubmit: async (v) => { const r = await post('/api/complaints', v); toast('Complaint sent.'); go(`/complaints/${r.data.complaint_id}`); },
  });
}

async function renderDetail(ctx) {
  const { data: c } = await get(`/api/complaints/${ctx.params.id}`);
  const role = ctx.user.role, isMgr = role === 'Property Manager', staff = role !== 'Tenant', closed = CLOSED.includes(c.status);
  const mine = String(c.assigned_to) === String(ctx.user.id);
  ctx.setTitle(`${c.category} complaint`);
  const actions = [];
  if (isMgr && !closed) actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => assign(ctx, c) }, c.assigned_to ? 'Reassign' : 'Assign'));
  if (staff && !closed) actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => respond(ctx, c) }, 'Respond'));
  if (staff && !closed && (isMgr || mine)) actions.push(h('button', { type: 'button', class: 'btn btn-primary', onClick: () => resolve(ctx, c) }, icon('check', { size: 18 }), 'Resolve'));

  return h('div', null,
    pageHeader({ title: `${c.category} complaint`, description: `Unit ${c.unit_number}, ${c.property}`, actions,
      breadcrumbs: [{ label: 'Complaints', href: '#/complaints' }, { label: `Unit ${c.unit_number}` }] }),
    staff && !closed && !isMgr && !mine ? alertBox('info', 'Only the assigned officer or a property manager can resolve this complaint. You can still respond to it.') : null,
    h('div', { class: 'card' }, h('dl', { class: 'kv' },
      h('div', null, h('dt', null, 'Status'), h('dd', null, statusBadge(c.status))),
      staff ? h('div', null, h('dt', null, 'Tenant'), h('dd', null, c.tenant_name)) : null,
      h('div', null, h('dt', null, 'Filed'), h('dd', null, fmtDateTime(c.created_at))),
      h('div', null, h('dt', null, 'Assigned to'), h('dd', null, c.assigned_to_name || 'Not assigned yet')),
      c.resolved_at ? h('div', null, h('dt', null, 'Closed'), h('dd', null, fmtDateTime(c.resolved_at))) : null),
      h('h2', { class: 'section-title', style: 'margin-top:1.25rem' }, 'What was reported'), h('p', null, c.description),
      c.resolution ? h('div', null, h('h2', { class: 'section-title', style: 'margin-top:1.25rem' }, 'Outcome'), h('p', null, c.resolution)) : null),
    h('div', { style: 'margin-top:2rem' }, section('Responses', timeline(c.responses.map((r) => ({ author: r.author, time: r.created_at, body: r.body })), 'No responses yet.'))));
}

async function assign(ctx, c) {
  let people;
  try { people = (await get(`/api/complaints/${c.complaint_id}/assignees`)).data; } catch (e) { toast(e.message, 'error'); return; }
  if (!people.length) { toast('There is nobody to assign this to.', 'error'); return; }
  formDialog({ title: 'Assign complaint', submitLabel: 'Assign', intro: 'The complaint moves to "Under Review".',
    fields: [{ name: 'user_id', label: 'Assign to', type: 'select', required: true, placeholder: 'Choose a person', options: people.map((p) => ({ value: p.user_id, label: `${p.full_name} (${p.role})` })) }],
    initial: { user_id: c.assigned_to || '' }, onSubmit: async (v) => { await post(`/api/complaints/${c.complaint_id}/assign`, v); toast('Complaint assigned.'); ctx.reload(); } });
}
function respond(ctx, c) {
  formDialog({ title: 'Respond to the tenant', submitLabel: 'Send response', intro: 'The tenant is notified and can read your response.',
    fields: [{ name: 'body', label: 'Response', type: 'textarea', required: true, maxlength: 2000 }],
    onSubmit: async (v) => { await post(`/api/complaints/${c.complaint_id}/respond`, v); toast('Response sent.'); ctx.reload(); } });
}
function resolve(ctx, c) {
  formDialog({ title: 'Close this complaint', submitLabel: 'Close complaint', intro: 'The tenant is told the outcome. A closed complaint cannot be reopened.',
    fields: [
      { name: 'status', label: 'Outcome', type: 'select', required: true, options: [{ value: 'Resolved', label: 'Resolved' }, { value: 'Closed', label: 'Closed without action' }] },
      { name: 'resolution', label: 'Explain the outcome', type: 'textarea', required: true, maxlength: 2000 },
    ], initial: { status: 'Resolved' },
    onSubmit: async (v) => { await post(`/api/complaints/${c.complaint_id}/resolve`, v); toast('Complaint closed.'); ctx.reload(); } });
}

export const routes = [
  { path: '/complaints', title: 'Complaints', roles: ROLES, nav: { label: 'Complaints', icon: 'message' }, render: renderList },
  { path: '/complaints/:id', title: 'Complaint', roles: ROLES, render: renderDetail },
];
