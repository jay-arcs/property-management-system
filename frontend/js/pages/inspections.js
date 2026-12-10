import { get, post, qs, getAll } from '../api.js';
import { h, pageHeader, dataTable, pager, statusBadge, emptyState, confirmDialog, formDialog, toast, fmtDate, fmtDateTime, nextId, alertBox, listHref, rememberList } from '../ui.js';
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
      i.notes ? h('div', null, h('h2', { class: 'section-title', style: 'margin-top:1.25rem' }, 'Notes'), h('p', null, i.notes)) : null));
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
