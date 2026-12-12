import { get, post, put, qs, getAll } from '../api.js';
import { h, pageHeader, dataTable, pager, statusBadge, confirmDialog, formDialog, toast, fmtDate, fmtDateTime, alertBox, listHref, rememberList, section,
  historyList, textBlock, actionButton, runAction, localToday as today, filterBar, isFiltered, resultsCount, listEmpty } from '../ui.js';
import { icon } from '../icons.js';
import { go } from '../router.js';

const ROLES = ['Property Manager', 'Maintenance Staff'];
const STATUSES = ['Scheduled', 'Completed', 'Cancelled'];

async function renderList(ctx) {
  rememberList('/inspections');
  const q = ctx.query, page = Math.max(1, parseInt(q.page, 10) || 1), isMgr = ctx.user.role === 'Property Manager';
  const res = await get('/api/inspections' + qs({ status: q.status, page, limit: 10 }));
  const filters = filterBar({ label: 'Filter inspections', path: '/inspections', query: q, fields: [
    { name: 'status', label: 'Status', kind: 'select', allLabel: 'All statuses', options: STATUSES },
  ] });
  const filtered = isFiltered(q, ['status']), noun = ['inspection', 'inspections'];
  const scheduleButton = (withIcon) => actionButton({ label: 'Schedule inspection', icon: withIcon ? 'plus' : null, kind: 'primary', onClick: () => schedule(ctx) });
  const table = res.data.length ? dataTable({
    caption: 'Inspections',
    columns: [
      { label: 'Date', render: (i) => h('a', { href: `#/inspections/${i.inspection_id}`, 'aria-label': `Inspection of unit ${i.unit_number} on ${fmtDate(i.scheduled_for)}` }, fmtDate(i.scheduled_for)) },
      { label: 'Unit', render: (i) => `${i.unit_number}, ${i.building}` }, { label: 'Property', key: 'property' },
      { label: 'Inspector', key: 'inspector_name' }, { label: 'Status', render: (i) => statusBadge(i.status) },
    ], rows: res.data })
    : listEmpty({ filtered, total: res.total, path: '/inspections', query: q, noun,
        title: 'No inspections yet', text: isMgr ? 'Schedule an inspection to get started.' : 'Inspections assigned to you will appear here.',
        action: isMgr ? scheduleButton(false) : null });
  return h('div', null,
    pageHeader({ title: 'Inspections', description: isMgr ? 'Scheduled and completed unit inspections.' : 'Inspections assigned to you.',
      actions: isMgr ? [scheduleButton(true)] : [] }),
    filters, resultsCount({ total: res.total, page, limit: res.limit, filtered, noun }),
    table, pager({ page, limit: res.limit, total: res.total, onPage: (n) => go('/inspections' + qs({ ...q, page: n })) }));
}

// "Me" plus the maintenance staff of one property.
const inspectorOptions = (user, staff) => [{ value: String(user.id), label: `Me (${user.name})` },
  ...staff.map((s) => ({ value: String(s.user_id), label: `${s.full_name} (maintenance)` }))];
const staffOf = async (propertyId) => (await get('/api/maintenance/staff' + qs({ propertyId }))).data;

async function schedule(ctx) {
  let units;
  try { units = await getAll('/api/units'); } catch (e) { toast(e.message, 'error'); return; }
  if (!units.data.length) { toast('There are no units to inspect.', 'error'); return; }
  let latest = 0;
  // The inspector list follows the chosen unit's property.
  const onUnit = async (unitId, inputs) => {
    const sel = inputs.inspector_id, keep = sel.value, ticket = ++latest;
    const unit = units.data.find((u) => String(u.unit_id) === unitId);
    let staff = [];
    if (unit) { try { staff = await staffOf(unit.property_id); } catch (e) { toast(e.message, 'error'); } }
    if (ticket !== latest) return;
    const opts = inspectorOptions(ctx.user, staff);
    sel.replaceChildren(...opts.map((o) => h('option', { value: o.value }, o.label)));
    if (opts.some((o) => o.value === keep)) sel.value = keep;
  };
  formDialog({
    title: 'Schedule inspection', submitLabel: 'Schedule',
    intro: 'The inspector, and the tenant if the unit is occupied, are notified.',
    fields: [
      { name: 'unit_id', label: 'Unit', type: 'select', required: true, placeholder: 'Choose a unit', onChange: onUnit, options: units.data.map((u) => ({ value: u.unit_id, label: `${u.property}, ${u.building}, unit ${u.unit_number}` })) },
      { name: 'inspector_id', label: 'Inspector', type: 'select', required: true, options: inspectorOptions(ctx.user, []),
        hint: 'Choose the unit first: only the maintenance staff of its property are listed.' },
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
  if (i.can_reschedule) actions.push(actionButton({ label: 'Reschedule', icon: 'clock', onClick: () => reschedule(ctx, i) }));
  if (scheduled && isMgr) actions.push(actionButton({ label: 'Cancel inspection', onClick: async () => {
    if (!(await confirmDialog({ title: 'Cancel this inspection?', message: 'The inspection is marked as cancelled and stays on record.', confirmLabel: 'Cancel inspection', danger: true }))) return;
    await runAction(() => post(`/api/inspections/${i.inspection_id}/cancel`), 'Inspection cancelled.', ctx.reload);
  } }));
  return h('div', null,
    pageHeader({ title: `Inspection of unit ${i.unit_number}`, description: `${i.property}, ${i.building}`, actions, status: statusBadge(i.status),
      back: { href: listHref('/inspections'), label: 'Back to inspections' },
      breadcrumbs: [{ label: 'Inspections', href: listHref('/inspections') }, { label: `Unit ${i.unit_number}` }] }),
    i.status === 'Completed' ? alertBox('info', 'This inspection is complete. Its findings are a permanent record.') : null,
    h('div', { class: 'card card-summary' }, h('dl', { class: 'kv' },
      h('div', null, h('dt', null, 'Scheduled for'), h('dd', null, fmtDate(i.scheduled_for))),
      h('div', null, h('dt', null, 'Inspector'), h('dd', null, i.inspector_name)), h('div', null, h('dt', null, 'Created'), h('dd', null, fmtDateTime(i.created_at)))),
      textBlock('Findings', i.findings),
      textBlock('Notes', i.notes)),
    h('div', { class: 'mt-8' }, section('Activity history', historyList(i.history || [], { labels: FIELD_LABELS, formatValue: (k, v) => shown(v),
      emptyText: 'No activity has been recorded yet. Inspections scheduled before history was added have none.' }))));
}

const FIELD_LABELS = { scheduled_for: 'Date', inspector: 'Inspector' };
// Inspection history values are short (a date or a name), so they are shown in full.
const shown = (v) => (v === null || v === undefined || v === '' ? 'none' : String(v));

// Manager only, while Scheduled. Reason required. The server records old and new date and inspector in the history.
async function reschedule(ctx, i) {
  let staff;
  try { staff = await staffOf(i.property_id); } catch (e) { toast(e.message, 'error'); return; }
  const inspectors = inspectorOptions(ctx.user, staff);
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
  { path: '/inspections', title: 'Inspections', roles: ROLES, nav: { label: 'Inspections', icon: 'search', group: 'operations' }, render: renderList },
  { path: '/inspections/:id', title: 'Inspection', roles: ROLES, render: renderDetail },
];
