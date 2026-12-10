import { get, post, put, qs, getAll } from '../api.js';
import { h, pageHeader, dataTable, pager, statusBadge, emptyState, formDialog, toast, fmtDate, fmtDateTime, nextId, alertBox, section, timeline, listHref, rememberList } from '../ui.js';
import { icon } from '../icons.js';
import { go } from '../router.js';

const ROLES = ['Tenant', 'Property Manager', 'Leasing Officer'];
const CATEGORIES = ['Noise', 'Neighbor', 'Facilities', 'Billing', 'Staff', 'Other'];
const STATUSES = ['Open', 'Under Review', 'Resolved', 'Closed', 'Withdrawn'];
const CLOSED = ['Resolved', 'Closed', 'Withdrawn'];
const opts = (list) => list.map((v) => ({ value: v, label: v }));
const FIELD_LABELS = { title: 'Title', category: 'Category', description: 'Description', status: 'Status', assigned_to: 'Assigned to' };
const short = (v) => { const s = v === null || v === undefined || v === '' ? 'none' : String(v); return s.length > 80 ? s.slice(0, 77) + '…' : s; };

async function renderList(ctx) {
  rememberList('/complaints');
  const q = ctx.query, page = Math.max(1, parseInt(q.page, 10) || 1), tenant = ctx.user.role === 'Tenant';
  const res = await get('/api/complaints' + qs({ search: q.search, status: q.status, page, limit: 10 }));
  const tid = nextId('q'), sid = nextId('s');
  const filters = h('form', { class: 'filters', role: 'search', 'aria-label': 'Filter complaints' },
    h('div', { class: 'field' }, h('label', { for: tid }, 'Search'), h('input', { id: tid, name: 'search', type: 'search', value: q.search || '', placeholder: tenant ? 'Title, category or unit' : 'Title, tenant, unit or property' })),
    h('div', { class: 'field' }, h('label', { for: sid }, 'Status'), h('select', { id: sid, name: 'status', value: q.status || '' }, h('option', { value: '' }, 'All statuses'), STATUSES.map((s) => h('option', { value: s }, s)))),
    h('div', { class: 'filters-actions' }, h('button', { type: 'submit', class: 'btn btn-primary' }, icon('search', { size: 18 }), 'Apply'), h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => go('/complaints') }, 'Reset')));
  filters.addEventListener('submit', (e) => { e.preventDefault(); go('/complaints' + qs({ search: filters.search.value.trim(), status: filters.status.value })); });
  const filtered = q.search || q.status;
  const table = res.data.length ? dataTable({
    caption: 'Complaints',
    columns: [
      { label: 'Complaint', render: (c) => h('span', null, h('a', { href: `#/complaints/${c.complaint_id}` }, c.title), h('div', { class: 'muted' }, c.category)) },
      ...(tenant ? [] : [{ label: 'Tenant', key: 'tenant_name' }]),
      { label: 'Location', render: (c) => h('span', null, `Unit ${c.unit_number}`, h('div', { class: 'muted' }, c.property)) },
      { label: 'Status', render: (c) => statusBadge(c.status) },
      { label: 'Assigned to', render: (c) => c.assigned_to_name || 'Not assigned' }, { label: 'Filed', render: (c) => fmtDate(c.created_at) },
      { label: 'Actions', actions: true, align: 'end', render: (c) => h('div', { class: 'cell-actions' },
        h('a', { class: 'btn btn-ghost btn-sm', href: `#/complaints/${c.complaint_id}`, 'aria-label': `View complaint ${c.title}` }, 'View'),
        c.can_edit ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': `Edit complaint ${c.title}`, onClick: () => editComplaint(ctx, c) }, 'Edit') : null) },
    ], rows: res.data })
    : emptyState({ title: 'No complaints', text: filtered ? 'Try different filters.' : tenant ? 'You have not filed any complaints.' : 'No complaints have been filed.' });
  return h('div', null,
    pageHeader({ title: 'Complaints', description: tenant ? 'Complaints you have filed and the responses to them.' : 'Review, respond to and resolve tenant complaints.',
      actions: tenant ? [h('button', { type: 'button', class: 'btn btn-primary', onClick: () => file(ctx) }, icon('plus', { size: 18 }), 'File a complaint')] : [] }),
    filters, table, pager({ page, limit: res.limit, total: res.total, onPage: (n) => go('/complaints' + qs({ ...q, page: n })) }));
}

const titleField = { name: 'title', label: 'Short title', required: true, maxlength: 150, hint: 'For example: Loud music every night. At least 3 characters.' };

async function file(ctx) {
  let leases;
  try { leases = (await getAll('/api/leases?status=Active')).data; } catch (e) { toast(e.message, 'error'); return; }
  if (!leases.length) { toast('Only tenants with an active lease can file complaints.', 'error'); return; }
  const seen = new Set();
  const units = leases.filter((l) => !seen.has(l.unit_id) && seen.add(l.unit_id)).map((l) => ({ value: l.unit_id, label: `Unit ${l.unit_number}, ${l.property}` }));
  formDialog({
    title: 'File a complaint', submitLabel: 'Send complaint', intro: 'Your complaint goes to the property management team. You can follow the response here.',
    fields: [
      ...(units.length > 1 ? [{ name: 'unit_id', label: 'Which unit is this about?', type: 'select', required: true, placeholder: 'Choose a unit', options: units }] : []),
      titleField,
      { name: 'category', label: 'Category', type: 'select', required: true, options: opts(CATEGORIES) },
      { name: 'description', label: 'What happened?', type: 'textarea', required: true, maxlength: 2000 },
    ],
    onSubmit: async (v) => { const r = await post('/api/complaints', v); toast('Complaint sent.'); go(`/complaints/${r.data.complaint_id}`); },
  });
}

// The tenant may edit until staff pick the complaint up. The server decides; the screen only shows the button when allowed.
function editComplaint(ctx, c) {
  formDialog({
    title: 'Edit complaint', submitLabel: 'Save changes',
    intro: 'You can edit your complaint until staff respond to it. Every change is recorded in the history.',
    fields: [titleField, { name: 'category', label: 'Category', type: 'select', required: true, options: opts(CATEGORIES) },
      { name: 'description', label: 'What happened?', type: 'textarea', required: true, maxlength: 2000 }],
    initial: { title: c.title, category: c.category, description: c.description },
    onSubmit: async (v) => { await put(`/api/complaints/${c.complaint_id}`, { title: v.title, category: v.category, description: v.description }); toast('Complaint updated.'); ctx.reload(); },
  });
}
function followUp(ctx, c) {
  formDialog({ title: 'Send a follow-up', submitLabel: 'Send follow-up',
    intro: 'Your original complaint stays as it is. The follow-up is added to the responses below.',
    fields: [{ name: 'body', label: 'Your message', type: 'textarea', required: true, maxlength: 2000 }],
    onSubmit: async (v) => { await post(`/api/complaints/${c.complaint_id}/follow-up`, v); toast('Follow-up sent.'); ctx.reload(); } });
}
function withdraw(ctx, c) {
  formDialog({ title: 'Withdraw this complaint?', submitLabel: 'Withdraw complaint', danger: true,
    intro: 'Staff are told that you withdrew it. A withdrawn complaint is closed and cannot be reopened. You can file a new complaint if you need to.',
    fields: [{ name: 'reason', label: 'Reason', type: 'textarea', required: true, maxlength: 1000 }],
    onSubmit: async (v) => { await post(`/api/complaints/${c.complaint_id}/withdraw`, v); toast('Complaint withdrawn.'); ctx.reload(); } });
}

function historyList(items, tenantView) {
  if (!items.length) return h('p', { class: 'muted' }, 'No activity has been recorded for this complaint. Complaints filed before history was added have none.');
  return h('ul', { class: 'timeline' }, items.map((i) => h('li', null,
    h('p', { class: 'timeline-meta' }, h('strong', null, tenantView ? i.actor : (i.actor_name || 'System')), ' · ', h('time', { datetime: i.created_at }, fmtDateTime(i.created_at))),
    h('p', null, i.summary),
    !tenantView && i.reason ? h('p', { class: 'muted' }, `Reason: ${i.reason}`) : null,
    !tenantView && i.changes ? h('ul', { class: 'plain-list' }, Object.entries(i.changes).map(([k, ch]) => h('li', { class: 'muted' }, `${FIELD_LABELS[k] || k}: ${short(ch.from)} → ${short(ch.to)}`))) : null)));
}

async function renderDetail(ctx) {
  const { data: c } = await get(`/api/complaints/${ctx.params.id}`);
  const role = ctx.user.role, isMgr = role === 'Property Manager', staff = role !== 'Tenant', closed = CLOSED.includes(c.status);
  const mine = String(c.assigned_to) === String(ctx.user.id);
  ctx.setTitle(c.title);
  const actions = [];
  if (c.can_edit) actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => editComplaint(ctx, c) }, icon('edit', { size: 18 }), 'Edit complaint'));
  if (c.can_follow_up) actions.push(h('button', { type: 'button', class: 'btn btn-primary', onClick: () => followUp(ctx, c) }, 'Send follow-up'));
  if (c.can_withdraw) actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => withdraw(ctx, c) }, 'Withdraw complaint'));
  if (isMgr && !closed) actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => assign(ctx, c) }, c.assigned_to ? 'Reassign' : 'Assign'));
  if (staff && !closed) actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => respond(ctx, c) }, 'Respond'));
  if (staff && !closed && (isMgr || mine)) actions.push(h('button', { type: 'button', class: 'btn btn-primary', onClick: () => resolve(ctx, c) }, icon('check', { size: 18 }), 'Resolve'));

  const notes = [];
  if (staff && !closed && !isMgr && !mine) notes.push(alertBox('info', 'Only the assigned officer or a property manager can resolve this complaint. You can still respond to it.'));
  if (c.status === 'Withdrawn') notes.push(alertBox('info', 'The tenant withdrew this complaint. It is closed and cannot be changed.'));
  if (!staff && c.status === 'Under Review' && !c.can_follow_up && c.can_withdraw && !c.responses.length) notes.push(alertBox('info', 'Staff are reviewing your complaint, so it can no longer be edited. You can withdraw it, or send a follow-up after staff respond.'));
  if (!staff && c.can_follow_up) notes.push(alertBox('info', 'Staff have responded. Your original complaint cannot be edited now, but you can send a follow-up message.'));

  return h('div', null,
    pageHeader({ title: c.title, description: `${c.category} · unit ${c.unit_number}, ${c.property}`, actions,
      back: { href: listHref('/complaints'), label: 'Back to complaints' },
      breadcrumbs: [{ label: 'Complaints', href: listHref('/complaints') }, { label: c.title }] }),
    notes,
    h('div', { class: 'card' }, h('dl', { class: 'kv' },
      h('div', null, h('dt', null, 'Status'), h('dd', null, statusBadge(c.status))),
      h('div', null, h('dt', null, 'Category'), h('dd', null, c.category)),
      staff ? h('div', null, h('dt', null, 'Tenant'), h('dd', null, c.tenant_name)) : null,
      h('div', null, h('dt', null, 'Filed'), h('dd', null, fmtDateTime(c.created_at))),
      h('div', null, h('dt', null, 'Assigned to'), h('dd', null, c.assigned_to_name || 'Not assigned yet')),
      c.resolved_at ? h('div', null, h('dt', null, 'Closed'), h('dd', null, fmtDateTime(c.resolved_at))) : null,
      c.withdrawn_at ? h('div', null, h('dt', null, 'Withdrawn'), h('dd', null, fmtDateTime(c.withdrawn_at))) : null),
      h('h2', { class: 'section-title', style: 'margin-top:1.25rem' }, 'What was reported'), h('p', null, c.description),
      c.resolution ? h('div', null, h('h2', { class: 'section-title', style: 'margin-top:1.25rem' }, 'Outcome'), h('p', null, c.resolution)) : null,
      c.withdrawal_reason ? h('div', null, h('h2', { class: 'section-title', style: 'margin-top:1.25rem' }, 'Reason for withdrawing'), h('p', null, c.withdrawal_reason)) : null),
    h('div', { style: 'margin-top:2rem' }, section('Responses', timeline(c.responses.map((r) => ({ author: r.author_role === 'Tenant' ? `${r.author} (tenant follow-up)` : r.author, time: r.created_at, body: r.body })), 'No responses yet.'))),
    h('div', { style: 'margin-top:2rem' }, section('Activity history', historyList(c.history || [], !staff))));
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
