import { get, post, put, qs, getAll } from '../api.js';
import { h, pageHeader, dataTable, pager, statusBadge, emptyState, confirmDialog, formDialog, toast, fmtDate, fmtDateTime, nextId, alertBox, listHref, rememberList, section } from '../ui.js';
import { icon } from '../icons.js';
import { go } from '../router.js';

const ROLES = ['Property Manager', 'Maintenance Staff'];
const STATUSES = ['Scheduled', 'Completed', 'Cancelled'];
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

async function renderList(ctx) {
  rememberList('/inspections');
  const q = ctx.query, page = Math.max(1, parseInt(q.page, 10) || 1), isMgr = ctx.user.role === 'Property Manager';
  const res = await get('/api/inspections' + qs({ status: q.status, page, limit: 10 }));
  const sid = nextId('s');
  const filters = h('form', { class: 'filters', role: 'search', 'aria-label': 'Filter inspections' },
    h('div', { class: 'field' }, h('label', { for: sid }, 'Status'), h('select', { id: sid, name: 'status', value: q.status || '' }, h('option', { value: '' }, 'All statuses'), STATUSES.map((s) => h('option', { value: s }, s)))),
    h('div', { class: 'filters-actions' }, h('button', { type: 'submit', class: 'btn btn-primary' }, 'Apply filter'), h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => go('/inspections') }, 'Reset')));
  filters.addEventListener('submit', (e) => { e.preventDefault(); go('/inspections' + qs({ status: filters.status.value })); });
  const table = res.data.length ? dataTable({
    caption: 'Inspections',
    columns: [
      { label: 'Date', render: (i) => h('a', { href: `#/inspections/${i.inspection_id}` }, fmtDate(i.scheduled_for)) },
      { label: 'Unit', render: (i) => `${i.unit_number}, ${i.building}` }, { label: 'Property', key: 'property' },
      { label: 'Inspector', key: 'inspector_name' }, { label: 'Status', render: (i) => statusBadge(i.status) },
    ], rows: res.data })
    : emptyState({ title: 'No inspections', text: q.status ? 'Try a different status.' : isMgr ? 'Schedule an inspection to get started.' : 'Inspections assigned to you will appear here.' });
  return h('div', null,
    pageHeader({ title: 'Inspections', description: isMgr ? 'Scheduled and completed unit inspections.' : 'Inspections assigned to you.',
      actions: isMgr ? [h('button', { type: 'button', class: 'btn btn-primary', onClick: () => schedule(ctx) }, icon('plus', { size: 18 }), 'Schedule inspection')] : [] }),
    filters, table, pager({ page, limit: res.limit, total: res.total, onPage: (n) => go('/inspections' + qs({ ...q, page: n })) }));
}

async function schedule(ctx) {
  let units, staff;
  try { [units, staff] = await Promise.all([getAll('/api/units'), get('/api/maintenance/staff')]); } catch (e) { toast(e.message, 'error'); return; }
  if (!units.data.length) { toast('There are no units to inspect.', 'error'); return; }
  const inspectors = [{ value: ctx.user.id, label: `Me (${ctx.user.name})` }, ...staff.data.map((s) => ({ value: s.user_id, label: `${s.full_name} (maintenance)` }))];
  formDialog({
    title: 'Schedule inspection', submitLabel: 'Schedule',
    intro: 'The inspector, and the tenant if the unit is occupied, are notified.',
    fields: [
      { name: 'unit_id', label: 'Unit', type: 'select', required: true, placeholder: 'Choose a unit', options: units.data.map((u) => ({ value: u.unit_id, label: `${u.property}, ${u.building}, unit ${u.unit_number}` })) },
      { name: 'inspector_id', label: 'Inspector', type: 'select', required: true, options: inspectors },
      { name: 'scheduled_for', label: 'Date', type: 'date', required: true, min: today() },
    ],
    onSubmit: async (v) => { const r = await post('/api/inspections', v); toast('Inspection scheduled.'); go(`/inspections/${r.data.inspection_id}`); },
  });
}

async function renderDetail(ctx) {
  const { data: i } = await get(`/api/inspections/${ctx.params.id}`);
  const isMgr = ctx.user.role === 'Property Manager', scheduled = i.status === 'Scheduled';
  ctx.setTitle(`Inspection of unit ${i.unit_number}`);
  const actions = [];
  if (scheduled) actions.push(h('button', { type: 'button', class: 'btn btn-primary', onClick: () => record(ctx, i) }, icon('check', { size: 18 }), 'Record findings'));
  if (i.can_reschedule) actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => reschedule(ctx, i) }, icon('clock', { size: 18 }), 'Reschedule'));
  if (scheduled && isMgr) actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: async () => {
    if (!(await confirmDialog({ title: 'Cancel this inspection?', message: 'The inspection is marked as cancelled and stays on record.', confirmLabel: 'Cancel inspection', danger: true }))) return;
    try { await post(`/api/inspections/${i.inspection_id}/cancel`); toast('Inspection cancelled.'); ctx.reload(); } catch (e) { toast(e.message, 'error'); }
  } }, 'Cancel inspection'));
  return h('div', null,
    pageHeader({ title: `Inspection of unit ${i.unit_number}`, description: `${i.property}, ${i.building}`, actions,
      back: { href: listHref('/inspections'), label: 'Back to inspections' },
      breadcrumbs: [{ label: 'Inspections', href: listHref('/inspections') }, { label: `Unit ${i.unit_number}` }] }),
    i.status === 'Completed' ? alertBox('info', 'This inspection is complete. Its findings are a permanent record.') : null,
    h('div', { class: 'card' }, h('dl', { class: 'kv' },
      h('div', null, h('dt', null, 'Status'), h('dd', null, statusBadge(i.status))), h('div', null, h('dt', null, 'Scheduled for'), h('dd', null, fmtDate(i.scheduled_for))),
      h('div', null, h('dt', null, 'Inspector'), h('dd', null, i.inspector_name)), h('div', null, h('dt', null, 'Created'), h('dd', null, fmtDateTime(i.created_at)))),
      i.findings ? h('div', null, h('h2', { class: 'section-title', style: 'margin-top:1.25rem' }, 'Findings'), h('p', null, i.findings)) : null,
      i.notes ? h('div', null, h('h2', { class: 'section-title', style: 'margin-top:1.25rem' }, 'Notes'), h('p', null, i.notes)) : null),
    h('div', { style: 'margin-top:2rem' }, section('Activity history', historyList(i.history || []))));
}

const FIELD_LABELS = { scheduled_for: 'Date', inspector: 'Inspector' };
const shown = (v) => (v === null || v === undefined || v === '' ? 'none' : String(v));
function historyList(items) {
  if (!items.length) return h('p', { class: 'muted' }, 'No activity has been recorded yet. Inspections scheduled before history was added have none.');
  return h('ul', { class: 'timeline' }, items.map((x) => h('li', null,
    h('p', { class: 'timeline-meta' }, h('strong', null, x.actor_name || 'System'), ' · ', h('time', { datetime: x.created_at }, fmtDateTime(x.created_at))),
    h('p', null, x.summary),
    x.reason ? h('p', { class: 'muted' }, `Reason: ${x.reason}`) : null,
    x.changes ? h('ul', { class: 'plain-list' }, Object.entries(x.changes).map(([k, c]) => h('li', { class: 'muted' }, `${FIELD_LABELS[k] || k}: ${shown(c.from)} → ${shown(c.to)}`))) : null)));
}

// Manager only, while Scheduled. Reason required. The server records old and new date and inspector in the history.
async function reschedule(ctx, i) {
  let staff;
  try { staff = await get('/api/maintenance/staff'); } catch (e) { toast(e.message, 'error'); return; }
  const inspectors = [{ value: String(ctx.user.id), label: `Me (${ctx.user.name})` }, ...staff.data.map((s) => ({ value: String(s.user_id), label: `${s.full_name} (maintenance)` }))];
  if (!inspectors.some((o) => o.value === String(i.inspector_id))) inspectors.push({ value: String(i.inspector_id), label: `${i.inspector_name} (current)` });
  formDialog({
    title: `Reschedule inspection of unit ${i.unit_number}`, submitLabel: 'Save changes',
    intro: 'Change the date, the inspector, or both. The inspector is notified, and the tenant too if the date changes.',
    fields: [
      { name: 'scheduled_for', label: 'Date', type: 'date', required: true, min: today() },
      { name: 'inspector_id', label: 'Inspector', type: 'select', required: true, options: inspectors },
      { name: 'reason', label: 'Reason for the change', type: 'textarea', required: true, maxlength: 1000, hint: 'Kept in the activity history.' },
    ],
    initial: { scheduled_for: i.scheduled_for, inspector_id: String(i.inspector_id) },
    onSubmit: async (v) => { await put(`/api/inspections/${i.inspection_id}`, v); toast('Inspection rescheduled.'); ctx.reload(); },
  });
}

function record(ctx, i) {
  formDialog({ title: 'Record findings', submitLabel: 'Complete inspection', intro: 'Once saved, the inspection is complete and cannot be edited.',
    fields: [{ name: 'findings', label: 'Findings', type: 'textarea', required: true, rows: 5, maxlength: 4000 }, { name: 'notes', label: 'Additional notes (optional)', type: 'textarea', maxlength: 2000 }],
    onSubmit: async (v) => { await post(`/api/inspections/${i.inspection_id}/complete`, v); toast('Inspection completed.'); ctx.reload(); } });
}

export const routes = [
  { path: '/inspections', title: 'Inspections', roles: ROLES, nav: { label: 'Inspections', icon: 'search' }, render: renderList },
  { path: '/inspections/:id', title: 'Inspection', roles: ROLES, render: renderDetail },
];
