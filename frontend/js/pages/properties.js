import { get, getAll, post, put, qs } from '../api.js';
import { h, pageHeader, dataTable, pager, statusBadge, emptyState, confirmDialog, formDialog, toast, money, fmtDate, nextId, section, listHref, rememberList } from '../ui.js';
import { icon } from '../icons.js';
import { go } from '../router.js';

const READERS = ['Administrator', 'Property Owner', 'Property Manager', 'Leasing Officer', 'Accountant'];
const PROPERTY_TYPES = ['Apartment', 'Condominium', 'Commercial', 'Mixed-Use'];
const UNIT_TYPES = ['Studio', '1BR', '2BR', '3BR', 'Commercial', 'Other'];
const opts = (list) => list.map((v) => ({ value: v, label: v }));
const isManager = (u) => u.role === 'Property Manager';
const isAdmin = (u) => u.role === 'Administrator';   // adds and archives properties, sets owners (decision P1b)

const propertyFields = [
  { name: 'name', label: 'Property name', required: true, maxlength: 150 },
  { name: 'property_type', label: 'Property type', type: 'select', required: true, options: opts(PROPERTY_TYPES) },
  { name: 'address_line', label: 'Street address', required: true, maxlength: 255, autocomplete: 'street-address' },
  { name: 'city', label: 'City', required: true, maxlength: 100 },
  { name: 'description', label: 'Description', type: 'textarea', maxlength: 2000 },
];
const buildingFields = [
  { name: 'name', label: 'Building name', required: true, maxlength: 100 },
  { name: 'floors', label: 'Number of floors', type: 'number', min: 1, max: 200, hint: 'Optional' },
];
const unitFields = [
  { name: 'unit_number', label: 'Unit number', required: true, maxlength: 20 },
  { name: 'unit_type', label: 'Unit type', type: 'select', required: true, options: opts(UNIT_TYPES) },
  { name: 'rental_rate', label: 'Monthly rent (PHP)', type: 'number', required: true, min: 0, step: '0.01', hint: 'Up to two decimal places' },
  { name: 'floor_area_sqm', label: 'Floor area (sqm)', type: 'number', min: 0, step: '0.01', hint: 'Optional' },
  { name: 'manual_status', label: 'Availability flag', type: 'select', options: opts(['Available', 'Reserved', 'Under Maintenance']),
    hint: 'Occupied and Vacant are worked out from leases automatically.' },
];

// ---------------- list ----------------
async function renderList(ctx) {
  rememberList('/properties');
  const q = ctx.query;
  const page = Math.max(1, parseInt(q.page, 10) || 1);
  const res = await get('/api/properties' + qs({ search: q.search, type: q.type, archived: q.archived === 'true' ? 'true' : '', page, limit: 10 }));

  const sId = nextId('s'), tId = nextId('t'), aId = nextId('a');
  const filters = h('form', { class: 'filters', role: 'search', 'aria-label': 'Filter properties' },
    h('div', { class: 'field' }, h('label', { for: sId }, 'Search'), h('input', { id: sId, name: 'search', type: 'search', value: q.search || '', placeholder: 'Name, address or city' })),
    h('div', { class: 'field' }, h('label', { for: tId }, 'Type'),
      h('select', { id: tId, name: 'type', value: q.type || '' }, h('option', { value: '' }, 'All types'), PROPERTY_TYPES.map((t) => h('option', { value: t }, t)))),
    h('div', { class: 'check' }, h('input', { id: aId, name: 'archived', type: 'checkbox', checked: q.archived === 'true' }), h('label', { for: aId }, 'Show archived')),
    h('div', { class: 'filters-actions' },
      h('button', { type: 'submit', class: 'btn btn-primary' }, icon('search', { size: 18 }), 'Apply'),
      h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => go('/properties') }, 'Reset')));
  filters.addEventListener('submit', (e) => {
    e.preventDefault();
    go('/properties' + qs({ search: filters.search.value.trim(), type: filters.type.value, archived: filters.archived.checked ? 'true' : '' }));
  });

  const actions = isAdmin(ctx.user) ? [h('button', { type: 'button', class: 'btn btn-primary', onClick: () => addPropertyDialog((id) => go(`/properties/${id}`)) }, icon('plus', { size: 18 }), 'Add property')] : [];
  const table = res.data.length ? dataTable({
    caption: 'Properties',
    columns: [
      { label: 'Property', render: (p) => h('a', { href: `#/properties/${p.property_id}` }, p.name) },
      { label: 'Type', key: 'property_type' },
      { label: 'Location', render: (p) => `${p.address_line}, ${p.city}` },
      { label: 'Buildings', key: 'buildings', align: 'end' },
      { label: 'Units', key: 'units', align: 'end' },
      { label: 'Occupancy', align: 'end', render: (p) => (p.units ? `${p.occupied_units} of ${p.units} (${Math.round((p.occupied_units / p.units) * 100)}%)` : 'No units') },
      { label: 'Status', render: (p) => (p.archived_at ? statusBadge('Closed') : statusBadge('Active')) },
    ], rows: res.data })
    : emptyState({ title: 'No properties found', text: q.search || q.type ? 'Try different filters.' : 'There are no properties to show yet.',
        action: isAdmin(ctx.user) && !q.search ? h('button', { type: 'button', class: 'btn btn-primary', onClick: () => addPropertyDialog((id) => go(`/properties/${id}`)) }, 'Add your first property') : null });

  return h('div', null,
    pageHeader({ title: 'Properties', description: 'Buildings and units you can see.', actions }),
    filters, table,
    pager({ page, limit: res.limit, total: res.total, onPage: (n) => go('/properties' + qs({ ...q, page: n })) }));
}

// Administrator only. Also used by the Property access page (admin.js). onCreated receives the new property id.
export async function addPropertyDialog(onCreated) {
  let owners, managers;
  try {
    [owners, managers] = await Promise.all([
      getAll('/api/admin/users' + qs({ role: 'Property Owner', active: 'true' })),
      getAll('/api/admin/users' + qs({ role: 'Property Manager', active: 'true' })),
    ]);
  } catch (e) { toast(e.message, 'error'); return; }
  formDialog({ title: 'Add property', submitLabel: 'Add property',
    intro: 'Choose the owner and a first manager now, or later on the Property access page. Tenants can apply for units only once the property has an active manager.',
    fields: [...propertyFields,
      { name: 'owner_user_id', label: 'Owner', type: 'select', options: [{ value: '', label: 'No owner yet' }, ...owners.data.map((u) => ({ value: u.user_id, label: `${u.full_name} (${u.email})` }))] },
      { name: 'manager_user_id', label: 'Property manager', type: 'select', options: [{ value: '', label: 'No manager yet' }, ...managers.data.map((u) => ({ value: u.user_id, label: `${u.full_name} (${u.email})` }))],
        hint: 'The manager adds the buildings and units.' }],
    onSubmit: async (v) => { const r = await post('/api/properties', v); toast('Property added.'); onCreated(r.data.property_id); } });
}

// ---------------- detail ----------------
async function renderDetail(ctx) {
  const id = ctx.params.id;
  const [{ data: p }, { data: buildings }] = await Promise.all([get(`/api/properties/${id}`), get(`/api/properties/${id}/buildings`)]);
  const unitLists = await Promise.all(buildings.map((b) => get(`/api/buildings/${b.building_id}/units`)));
  // CHANGED in P2: the manager and the Administrator also see archived units (the manager can restore them).
  const showArchived = isManager(ctx.user) || isAdmin(ctx.user);
  const archivedUnits = showArchived ? (await get(`/api/properties/${id}/archived-units`)).data : [];
  ctx.setTitle(p.name);
  // Buildings and units: the assigned manager (the server checks the assignment). Property details: the manager or
  // the Administrator. Archiving a property: the Administrator only.
  const canEdit = isManager(ctx.user) && !p.archived_at;
  const actions = [];
  if ((canEdit || isAdmin(ctx.user)) && !p.archived_at) actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => editProperty(ctx, p) }, icon('edit', { size: 18 }), 'Edit'));
  if (isAdmin(ctx.user) && !p.archived_at) actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => archiveProperty(ctx, p) }, icon('archive', { size: 18 }), 'Archive'));
  if (isAdmin(ctx.user) && p.archived_at) actions.push(h('button', { type: 'button', class: 'btn btn-primary', onClick: () => restoreProperty(ctx, p) }, icon('refresh', { size: 18 }), 'Restore'));

  const info = h('div', { class: 'card' }, h('dl', { class: 'kv' },
    h('div', null, h('dt', null, 'Type'), h('dd', null, p.property_type)),
    h('div', null, h('dt', null, 'Address'), h('dd', null, `${p.address_line}, ${p.city}`)),
    h('div', null, h('dt', null, 'Owner'), h('dd', null, p.owner_name || h('span', { class: 'muted' }, 'Not set (the Administrator assigns the owner)'))),
    h('div', null, h('dt', null, 'Status'), h('dd', null, p.archived_at ? statusBadge('Closed') : statusBadge('Active'))),
    p.archived_at ? h('div', null, h('dt', null, 'Archived on'), h('dd', null, fmtDate(p.archived_at))) : null),
    p.description ? h('p', { style: 'margin-top:1rem' }, p.description) : null);

  const buildingSections = buildings.length ? buildings.map((b, i) => buildingCard(ctx, p, b, unitLists[i].data, canEdit))
    : [emptyState({ title: 'No buildings yet', text: canEdit ? 'Add a building, then add its units.' : isAdmin(ctx.user) ? 'The assigned property manager adds the buildings and units.' : 'Buildings will appear here once they are added.',
        action: canEdit ? h('button', { type: 'button', class: 'btn btn-primary', onClick: () => addBuilding(ctx, p) }, 'Add building') : null })];

  return h('div', null,
    pageHeader({ title: p.name, description: `${p.property_type} in ${p.city}`, actions,
      back: { href: listHref('/properties'), label: 'Back to properties' },
      breadcrumbs: [{ label: 'Properties', href: listHref('/properties') }, { label: p.name }] }),
    info,
    h('div', { class: 'section', style: 'margin-top:2rem' },
      h('div', { class: 'section-head' }, h('h2', { class: 'section-title' }, 'Buildings and units'),
        canEdit && buildings.length ? h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onClick: () => addBuilding(ctx, p) }, icon('plus', { size: 16 }), 'Add building') : null),
      buildingSections),
    archivedUnits.length ? archivedSection(ctx, archivedUnits, canEdit) : null);
}

// Archived units. Restoring does not change the unit's status: a unit still held by a lease or an application
// stays unavailable, because availability is always worked out from the leases and applications.
function archivedSection(ctx, units, canEdit) {
  return h('div', { class: 'section', style: 'margin-top:2rem' },
    h('div', { class: 'section-head' }, h('h2', { class: 'section-title' }, 'Archived units')),
    dataTable({
      caption: 'Archived units',
      columns: [
        { label: 'Unit', key: 'unit_number' }, { label: 'Building', key: 'building' }, { label: 'Type', key: 'unit_type' },
        { label: 'Monthly rent', align: 'end', render: (u) => money(u.rental_rate) },
        { label: 'Archived on', render: (u) => fmtDate(u.archived_at) },
        ...(canEdit ? [{ label: 'Actions', actions: true, align: 'end', render: (u) => h('div', { class: 'cell-actions' },
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': `Restore unit ${u.unit_number}`, onClick: () => restoreUnit(ctx, u) }, 'Restore')) }] : []),
      ], rows: units }));
}

function buildingCard(ctx, p, b, units, canEdit) {
  const head = h('div', { class: 'building-head' },
    h('div', null, h('h3', null, b.name), h('p', { class: 'muted' }, `${b.floors ? b.floors + ' floors · ' : ''}${units.length} unit${units.length === 1 ? '' : 's'}`)),
    canEdit ? h('div', { class: 'cell-actions' },
      h('button', { type: 'button', class: 'btn btn-secondary btn-sm', 'aria-label': `Edit building ${b.name}`, onClick: () => editBuilding(ctx, b) }, icon('edit', { size: 16 }), 'Edit'),
      h('button', { type: 'button', class: 'btn btn-secondary btn-sm', 'aria-label': `Add unit to ${b.name}`, onClick: () => addUnit(ctx, b) }, icon('plus', { size: 16 }), 'Add unit')) : null);
  const body = units.length ? dataTable({
    caption: `Units in ${b.name}`,
    columns: [
      { label: 'Unit', key: 'unit_number' }, { label: 'Type', key: 'unit_type' },
      { label: 'Area', align: 'end', render: (u) => (u.floor_area_sqm ? `${u.floor_area_sqm} sqm` : null) },
      { label: 'Monthly rent', align: 'end', render: (u) => money(u.rental_rate) },
      { label: 'Status', render: (u) => statusBadge(u.effective_status) },
      ...(canEdit ? [{ label: 'Actions', actions: true, align: 'end', render: (u) => h('div', { class: 'cell-actions' },
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': `Edit unit ${u.unit_number}`, onClick: () => editUnit(ctx, u) }, 'Edit'),
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': `Archive unit ${u.unit_number}`, onClick: () => archiveUnit(ctx, u) }, 'Archive')) }] : []),
    ], rows: units })
    : h('p', { class: 'muted' }, 'No units in this building yet.');
  return h('div', { class: 'building' }, head, body);
}

const saved = (ctx, msg) => { toast(msg); ctx.reload(); };

function editProperty(ctx, p) {
  formDialog({ title: 'Edit property', fields: propertyFields, initial: p,
    // No owner field: the owner is set by the Administrator only (Property access page).
    onSubmit: async (v) => { await put(`/api/properties/${p.property_id}`, v); saved(ctx, 'Property updated.'); } });
}
async function archiveProperty(ctx, p) {
  if (!(await confirmDialog({ title: 'Archive this property?', message: `"${p.name}" will be hidden from active lists. A property cannot be archived while any of its units has an active, draft or pending lease, or an open or approved application.`, confirmLabel: 'Archive property', danger: true }))) return;
  try { await post(`/api/properties/${p.property_id}/archive`); toast('Property archived.'); go('/properties'); }
  catch (e) { toast(e.message, 'error'); }
}
async function restoreProperty(ctx, p) {
  if (!(await confirmDialog({ title: 'Restore this property?', message: `"${p.name}" will be active again. Its units are only offered to applicants if a property manager is assigned and no lease or application still holds them.`, confirmLabel: 'Restore property' }))) return;
  try { await post(`/api/properties/${p.property_id}/restore`); saved(ctx, 'Property restored.'); }
  catch (e) { toast(e.message, 'error'); }
}
async function restoreUnit(ctx, u) {
  if (!(await confirmDialog({ title: `Restore unit ${u.unit_number}?`, message: 'The unit comes back with its saved status. It is not offered to applicants while a lease or application still holds it.', confirmLabel: 'Restore unit' }))) return;
  try { await post(`/api/units/${u.unit_id}/restore`); saved(ctx, 'Unit restored.'); }
  catch (e) { toast(e.message, 'error'); }
}
function addBuilding(ctx, p) {
  formDialog({ title: 'Add building', fields: buildingFields, submitLabel: 'Add building',
    onSubmit: async (v) => { await post(`/api/properties/${p.property_id}/buildings`, v); saved(ctx, 'Building added.'); } });
}
function editBuilding(ctx, b) {
  formDialog({ title: 'Edit building', fields: buildingFields, initial: b,
    onSubmit: async (v) => { await put(`/api/buildings/${b.building_id}`, v); saved(ctx, 'Building updated.'); } });
}
function addUnit(ctx, b) {
  formDialog({ title: `Add unit to ${b.name}`, fields: unitFields, initial: { manual_status: 'Available', unit_type: 'Studio' }, submitLabel: 'Add unit',
    onSubmit: async (v) => { await post(`/api/buildings/${b.building_id}/units`, v); saved(ctx, 'Unit added.'); } });
}
function editUnit(ctx, u) {
  formDialog({ title: `Edit unit ${u.unit_number}`, fields: unitFields, initial: u,
    onSubmit: async (v) => { await put(`/api/units/${u.unit_id}`, v); saved(ctx, 'Unit updated.'); } });
}
async function archiveUnit(ctx, u) {
  if (!(await confirmDialog({ title: `Archive unit ${u.unit_number}?`, message: 'The unit will no longer be offered to applicants. A unit cannot be archived while it has an active, draft or pending lease, or an open or approved application.', confirmLabel: 'Archive unit', danger: true }))) return;
  try { await post(`/api/units/${u.unit_id}/archive`); saved(ctx, 'Unit archived.'); }
  catch (e) { toast(e.message, 'error'); }
}

export const routes = [
  { path: '/properties', title: 'Properties', roles: READERS, nav: { label: 'Properties', icon: 'building' }, render: renderList },
  { path: '/properties/:id', title: 'Property', roles: READERS, render: renderDetail },
];
