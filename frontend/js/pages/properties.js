import { get, getAll, post, put, qs, ApiError } from '../api.js';
import { h, pageHeader, dataTable, pager, statusBadge, emptyState, confirmDialog, formDialog, toast, money, fmtDate, section, listHref, rememberList,
  opts, actionButton, runAction, textBlock, filterBar, isFiltered, resultsCount, listEmpty, openDialog, moreMenu, closeDialog, nextId } from '../ui.js';
import { icon } from '../icons.js';
import { go } from '../router.js';

const READERS = ['Administrator', 'Property Owner', 'Property Manager', 'Leasing Officer', 'Accountant'];
const PROPERTY_TYPES = ['Apartment', 'Condominium', 'Commercial', 'Mixed-Use'];
const UNIT_TYPES = ['Studio', '1BR', '2BR', '3BR', 'Commercial', 'Other'];
const PLACEHOLDER = 'assets/images/property-placeholder.svg';      // shown when a property has no photo
const photoSrc = (id) => `/api/property-photos/${id}`;
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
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
  const filters = filterBar({ label: 'Filter properties', path: '/properties', query: q, fields: [
    { name: 'search', label: 'Search', kind: 'search', placeholder: 'Name, address or city' },
    { name: 'type', label: 'Type', kind: 'select', allLabel: 'All types', options: PROPERTY_TYPES },
    // The API returns archived properties only (not active ones too) when this is ticked.
    { name: 'archived', label: 'Archived properties only', kind: 'check' },
  ] });
  const filtered = isFiltered(q, ['search', 'type', 'archived']), noun = ['property', 'properties'];
  const addButton = (withIcon, label) => actionButton({ label, icon: withIcon ? 'plus' : null, kind: 'primary', onClick: () => addPropertyDialog((id) => go(`/properties/${id}`)) });
  const table = res.data.length ? propertyCards(res.data)
    : listEmpty({ filtered, total: res.total, path: '/properties', query: q, noun,
        title: 'No properties yet', text: isAdmin(ctx.user) ? 'Add a property, then choose its owner and manager.' : 'Properties you are given access to will appear here.',
        action: isAdmin(ctx.user) ? addButton(false, 'Add your first property') : null });

  return h('div', null,
    pageHeader({ title: 'Properties', description: 'Buildings and units you can see.', actions: isAdmin(ctx.user) ? [addButton(true, 'Add property')] : [] }),
    filters, resultsCount({ total: res.total, page, limit: res.limit, filtered, noun }), table,
    pager({ page, limit: res.limit, total: res.total, onPage: (n) => go('/properties' + qs({ ...q, page: n })) }));
}

// Property cards: photo area, name, address, status and the numbers the list already returns
function propertyCards(rows) {
  return h('ul', { class: 'prop-grid', 'aria-label': 'Properties' }, rows.map((p) => {
    const pct = p.units ? Math.round((p.occupied_units / p.units) * 100) : 0;
    return h('li', { class: 'prop-card' },
      h('img', { class: 'prop-card-img', src: p.cover_photo_id ? photoSrc(p.cover_photo_id) : PLACEHOLDER, width: '400', height: '250', alt: '', loading: 'lazy' }),
      h('div', { class: 'prop-card-body' },
        h('div', { class: 'prop-card-tags' }, h('span', { class: 'badge badge-neutral' }, p.property_type), p.archived_at ? statusBadge('Archived') : statusBadge('Active')),
        h('h2', { class: 'prop-card-title' }, h('a', { href: `#/properties/${p.property_id}` }, p.name)),
        h('p', { class: 'prop-card-addr' }, icon('mapPin', { size: 16 }), `${p.address_line}, ${p.city}`),
        h('dl', { class: 'prop-card-stats' },
          h('div', null, h('dt', null, 'Buildings'), h('dd', null, String(p.buildings))),
          h('div', null, h('dt', null, 'Units'), h('dd', null, String(p.units))),
          h('div', null, h('dt', null, 'Occupied'), h('dd', null, p.units ? `${pct}%` : '—'))),
        h('div', { class: 'meter', 'aria-hidden': 'true' }, h('span', { style: `width: ${pct}%` })),
        h('p', { class: 'prop-card-occ' }, p.units ? `${p.occupied_units} of ${p.units} units occupied` : 'No units yet')));
  }));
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
  const [{ data: p }, { data: buildings }, photoRes] = await Promise.all([get(`/api/properties/${id}`), get(`/api/properties/${id}/buildings`), get(`/api/properties/${id}/photos`)]);
  const photos = photoRes.data, cover = photos.find((ph) => ph.is_cover);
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
  if (isAdmin(ctx.user) && !p.archived_at) actions.push(actionButton({ label: 'Archive', icon: 'archive', onClick: () => archiveProperty(ctx, p) }));
  if (isAdmin(ctx.user) && p.archived_at) actions.push(actionButton({ label: 'Restore', icon: 'refresh', kind: 'primary', onClick: () => restoreProperty(ctx, p) }));

  const info = h('div', { class: 'card card-summary prop-overview' },
    h('figure', { class: 'prop-figure' },
      h('img', { src: cover ? photoSrc(cover.photo_id) : PLACEHOLDER, width: '800', height: '500', alt: cover ? photoAlt(p, photos, cover) : '' }),
      h('figcaption', null, cover ? (cover.caption || 'Cover photo') : 'No photo yet')),
    h('div', null, h('dl', { class: 'kv' },
    h('div', null, h('dt', null, 'Type'), h('dd', null, p.property_type)),
    h('div', null, h('dt', null, 'Address'), h('dd', null, `${p.address_line}, ${p.city}`)),
    h('div', null, h('dt', null, 'Owner'), h('dd', null, p.owner_name || h('span', { class: 'muted' }, 'Not set (the Administrator assigns the owner)'))),
    p.archived_at ? h('div', null, h('dt', null, 'Archived on'), h('dd', null, fmtDate(p.archived_at))) : null),
    textBlock('Description', p.description)));

  const buildingSections = buildings.length ? buildings.map((b, i) => buildingCard(ctx, p, b, unitLists[i].data, canEdit))
    : [emptyState({ title: 'No buildings yet', text: canEdit ? 'Add a building, then add its units.' : isAdmin(ctx.user) ? 'The assigned property manager adds the buildings and units.' : 'Buildings will appear here once they are added.',
        action: canEdit ? h('button', { type: 'button', class: 'btn btn-primary', onClick: () => addBuilding(ctx, p) }, 'Add building') : null })];

  return h('div', null,
    pageHeader({ title: p.name, description: `${p.property_type} in ${p.city}`, actions, status: p.archived_at ? statusBadge('Archived') : statusBadge('Active'),
      back: { href: listHref('/properties'), label: 'Back to properties' },
      breadcrumbs: [{ label: 'Properties', href: listHref('/properties') }, { label: p.name }] }),
    info,
    photoSection(ctx, p, photos, photoRes.max || 10, canEdit),
    h('div', { class: 'section mt-8' },
      h('div', { class: 'section-head' }, h('h2', { class: 'section-title' }, 'Buildings and units'),
        canEdit && buildings.length ? h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onClick: () => addBuilding(ctx, p) }, icon('plus', { size: 16 }), 'Add building') : null),
      buildingSections),
    archivedUnits.length ? archivedSection(ctx, archivedUnits, canEdit) : null);
}

function archivedSection(ctx, units, canEdit) {
  return h('div', { class: 'section mt-8' },
    h('div', { class: 'section-head' }, h('h2', { class: 'section-title' }, 'Archived units')),
    dataTable({
      caption: 'Archived units',
      columns: [
        { label: 'Unit', key: 'unit_number' }, { label: 'Building', key: 'building' }, { label: 'Type', key: 'unit_type' },
        { label: 'Monthly rent', align: 'end', render: (u) => money(u.rental_rate) },
        { label: 'Archived on', render: (u) => fmtDate(u.archived_at) },
        ...(canEdit ? [{ label: 'Actions', actions: true, align: 'end', render: (u) => h('div', { class: 'cell-actions' },
          actionButton({ label: 'Restore', kind: 'ghost', size: 'sm', ariaLabel: `Restore unit ${u.unit_number}`, onClick: () => restoreUnit(ctx, u) })) }] : []),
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
        actionButton({ label: 'Archive', kind: 'ghost', size: 'sm', ariaLabel: `Archive unit ${u.unit_number}`, onClick: () => archiveUnit(ctx, u) })) }] : []),
    ], rows: units })
    : h('p', { class: 'muted' }, 'No units in this building yet.');
  return h('div', { class: 'building' }, head, body);
}

const saved = (ctx, msg) => { toast(msg); ctx.reload(); };

// ---------------- photos (S8) ----------------
const photoAlt = (p, photos, ph) => ph.caption || `Photo ${photos.indexOf(ph) + 1} of ${p.name}`;

function photoSection(ctx, p, photos, max, canEdit) {
  const addBtn = (primary) => h('button', { type: 'button', class: `btn ${primary ? 'btn-primary' : 'btn-secondary btn-sm'}`, onClick: () => addPhoto(ctx, p) },
    icon('plus', { size: primary ? 18 : 16 }), 'Add photo');
  const canAdd = canEdit && photos.length < max;
  const body = photos.length ? h('ul', { class: 'photo-grid' }, photos.map((ph, i) => h('li', { class: 'photo-item' },
      h('button', { type: 'button', class: 'photo-thumb', 'aria-label': `Open ${photoAlt(p, photos, ph)}`, onClick: () => viewPhotos(p, photos, i) },
        h('img', { src: photoSrc(ph.photo_id), width: '320', height: '240', alt: '', loading: 'lazy' })),
      ph.is_cover ? h('span', { class: 'badge badge-success photo-cover' }, 'Cover') : null,
      ph.caption ? h('p', { class: 'photo-caption' }, ph.caption) : null,
      canEdit ? h('div', { class: 'photo-menu' }, moreMenu([
        ph.is_cover ? null : h('button', { type: 'button', class: 'btn btn-ghost', onClick: () => updatePhoto(ctx, ph, { cover: true }, 'Cover photo changed.') }, 'Set as cover'),
        i > 0 ? h('button', { type: 'button', class: 'btn btn-ghost', onClick: () => updatePhoto(ctx, ph, { move: 'earlier' }, 'Photo moved.') }, 'Move earlier') : null,
        i < photos.length - 1 ? h('button', { type: 'button', class: 'btn btn-ghost', onClick: () => updatePhoto(ctx, ph, { move: 'later' }, 'Photo moved.') }, 'Move later') : null,
        h('button', { type: 'button', class: 'btn btn-ghost', onClick: () => editCaption(ctx, ph) }, 'Edit caption'),
        h('button', { type: 'button', class: 'btn btn-ghost btn-danger', onClick: () => removePhoto(ctx, p, photos, ph) }, 'Remove'),
      ].filter(Boolean), `Photo actions for ${photoAlt(p, photos, ph)}`)) : null)))
    : emptyState({ title: 'No photos yet', image: false,
        text: canEdit ? `Add up to ${max} photos. The first one becomes the cover.` : 'Photos will appear here once the property manager adds them.',
        action: canEdit && !p.archived_at ? addBtn(true) : null });
  return h('div', { class: 'section mt-8' },
    h('div', { class: 'section-head' }, h('h2', { class: 'section-title' }, 'Photos'),
      canEdit && photos.length ? h('span', { class: 'muted' }, `${photos.length} of ${max} photos`) : null,
      canAdd && photos.length ? addBtn(false) : null),
    body);
}

// Large view with Previous / Next (and the arrow keys)
function viewPhotos(p, photos, start) {
  let i = start;
  const img = h('img', { class: 'photo-view-img', alt: '' });
  const cap = h('p', { class: 'photo-view-caption' });
  const count = h('p', { class: 'muted', 'aria-live': 'polite' });
  const show = () => {
    const ph = photos[i];
    img.src = photoSrc(ph.photo_id); img.alt = photoAlt(p, photos, ph);
    cap.textContent = ph.caption || ''; cap.hidden = !ph.caption;
    count.textContent = `Photo ${i + 1} of ${photos.length}`;
  };
  const step = (d) => { i = (i + d + photos.length) % photos.length; show(); };
  const many = photos.length > 1;
  const dlg = openDialog({ title: `${p.name} photos`, wide: true,
    content: h('figure', { class: 'photo-view' }, img, h('figcaption', null, cap, count)),
    actions: [
      many ? h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => step(-1) }, icon('chevronL', { size: 18 }), 'Previous') : null,
      many ? h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => step(1) }, 'Next', icon('chevronR', { size: 18 })) : null,
      h('button', { type: 'button', class: 'btn btn-primary', onClick: closeDialog }, 'Close'),
    ].filter(Boolean) });
  dlg.addEventListener('keydown', (e) => {
    if (!many || e.target.closest('input, textarea, select')) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); } else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
  });
  show();
}

function addPhoto(ctx, p) {
  formDialog({ title: 'Add photo', submitLabel: 'Upload photo',
    fields: [
      { name: 'file', label: 'Photo', type: 'file', required: true, accept: 'image/jpeg,image/png,image/webp',
        hint: 'JPEG, PNG or WebP, up to 5 MB. Location data is removed from JPEG photos.' },
      { name: 'caption', label: 'Caption', maxlength: 150, hint: 'Optional. Describes the photo for people who cannot see it.' },
    ],
    onSubmit: async (v) => {
      if (v.file.size > MAX_PHOTO_BYTES) throw new ApiError(400, 'That photo is larger than 5 MB.');
      const fd = new FormData();
      if (v.caption) fd.append('caption', v.caption);
      fd.append('file', v.file);
      await post(`/api/properties/${p.property_id}/photos`, fd); saved(ctx, 'Photo added.');
    } });
}
function editCaption(ctx, ph) {
  formDialog({ title: 'Edit caption', initial: { caption: ph.caption || '' },
    fields: [{ name: 'caption', label: 'Caption', maxlength: 150, hint: 'Leave empty to remove the caption.' }],
    onSubmit: async (v) => { await put(`/api/property-photos/${ph.photo_id}`, { caption: v.caption }); saved(ctx, 'Caption saved.'); } });
}
const updatePhoto = (ctx, ph, body, msg) => runAction(() => put(`/api/property-photos/${ph.photo_id}`, body), msg, ctx.reload);
async function removePhoto(ctx, p, photos, ph) {
  if (!(await confirmDialog({ title: 'Remove this photo?', message: `"${photoAlt(p, photos, ph)}" will no longer be shown. The record is kept for the history.${ph.is_cover ? ' The next photo becomes the cover.' : ''}`,
    confirmLabel: 'Remove photo', danger: true }))) return;
  await runAction(() => post(`/api/property-photos/${ph.photo_id}/remove`), 'Photo removed.', ctx.reload);
}

function editProperty(ctx, p) {
  formDialog({ title: 'Edit property', fields: propertyFields, initial: p,
    // No owner field: the owner is set by the Administrator only (Property access page).
    onSubmit: async (v) => { await put(`/api/properties/${p.property_id}`, v); saved(ctx, 'Property updated.'); } });
}
async function archiveProperty(ctx, p) {
  if (!(await confirmDialog({ title: 'Archive this property?', message: `"${p.name}" will be hidden from active lists. A property cannot be archived while any of its units has an active, draft or pending lease, or an open or approved application.`, confirmLabel: 'Archive property', danger: true }))) return;
  await runAction(() => post(`/api/properties/${p.property_id}/archive`), 'Property archived.', () => go('/properties'));
}
async function restoreProperty(ctx, p) {
  if (!(await confirmDialog({ title: 'Restore this property?', message: `"${p.name}" will be active again. Its units are only offered to applicants if a property manager is assigned and no lease or application still holds them.`, confirmLabel: 'Restore property' }))) return;
  await runAction(() => post(`/api/properties/${p.property_id}/restore`), 'Property restored.', ctx.reload);
}
async function restoreUnit(ctx, u) {
  if (!(await confirmDialog({ title: `Restore unit ${u.unit_number}?`, message: 'The unit comes back with its saved status. It is not offered to applicants while a lease or application still holds it.', confirmLabel: 'Restore unit' }))) return;
  await runAction(() => post(`/api/units/${u.unit_id}/restore`), 'Unit restored.', ctx.reload);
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
  await runAction(() => post(`/api/units/${u.unit_id}/archive`), 'Unit archived.', ctx.reload);
}

export const routes = [
  { path: '/properties', title: 'Properties', roles: READERS, nav: { label: 'Properties', icon: 'building', group: 'leasing' }, render: renderList },
  { path: '/properties/:id', title: 'Property', roles: READERS, render: renderDetail },
];
