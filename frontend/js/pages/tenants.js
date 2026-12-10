// NEW in P2: Tenants page for the Property Manager and the Leasing Officer.
// The list and the detail only show tenants who have a lease or an application at a property the user can see.
// The server applies that rule; the tenantId filters on leases and applications only narrow it, never widen it.
import { get, getAll, qs } from '../api.js';
import { h, pageHeader, dataTable, pager, statusBadge, money, fmtDate, section, listHref, rememberList, filterBar, isFiltered, resultsCount, listEmpty } from '../ui.js';
import { go } from '../router.js';

const ROLES = ['Property Manager', 'Leasing Officer'];

async function renderList(ctx) {
  rememberList('/tenants');
  const q = ctx.query;
  const page = Math.max(1, parseInt(q.page, 10) || 1);
  const res = await get('/api/tenants' + qs({ search: q.search, page, limit: 10 }));
  const filters = filterBar({ label: 'Search tenants', path: '/tenants', query: q, fields: [
    { name: 'search', label: 'Search', kind: 'search', placeholder: 'Name or email' },
  ] });
  const filtered = isFiltered(q, ['search']), noun = ['tenant', 'tenants'];
  const table = res.data.length ? dataTable({
    caption: 'Tenants',
    columns: [
      { label: 'Name', render: (t) => h('a', { href: `#/tenants/${t.tenant_id}` }, t.full_name) },
      { label: 'Email', key: 'email' },
      { label: 'Phone', render: (t) => t.phone || h('span', { class: 'muted' }, 'Not given') },
    ], rows: res.data })
    : listEmpty({ filtered, total: res.total, path: '/tenants', query: q, noun,
        title: 'No tenants yet', text: 'Tenants with a lease or application at your properties will appear here.' });

  return h('div', null,
    pageHeader({ title: 'Tenants', description: 'Tenants with a lease or application at your properties.' }),
    filters, resultsCount({ total: res.total, page, limit: res.limit, filtered, noun }), table,
    pager({ page, limit: res.limit, total: res.total, onPage: (n) => go('/tenants' + qs({ ...q, page: n })) }));
}

async function renderDetail(ctx) {
  const id = ctx.params.id;
  const { data: t } = await get(`/api/tenants/${id}`);
  const [leases, apps] = await Promise.all([
    getAll('/api/leases' + qs({ tenantId: t.tenant_id })),
    getAll('/api/applications' + qs({ tenantId: t.tenant_id })),
  ]);
  ctx.setTitle(t.full_name);
  const dash = (v) => v || h('span', { class: 'muted' }, 'Not given');

  const profile = h('div', { class: 'card' }, h('dl', { class: 'kv' },
    h('div', null, h('dt', null, 'Email'), h('dd', null, t.email)),
    h('div', null, h('dt', null, 'Phone'), h('dd', null, dash(t.phone))),
    h('div', null, h('dt', null, 'Birth date'), h('dd', null, t.birth_date ? fmtDate(t.birth_date) : dash(null))),
    h('div', null, h('dt', null, 'Previous address'), h('dd', null, dash(t.address_prev))),
    h('div', null, h('dt', null, 'Emergency contact'), h('dd', null,
      t.emergency_contact_name ? `${t.emergency_contact_name}${t.emergency_contact_phone ? ', ' + t.emergency_contact_phone : ''}` : dash(null)))));

  const leaseTable = leases.data.length ? dataTable({
    caption: `Leases of ${t.full_name}`,
    columns: [
      { label: 'Lease', render: (l) => h('a', { href: `#/leases/${l.lease_id}` }, `Lease #${l.lease_id}`) },
      { label: 'Unit', render: (l) => `${l.unit_number}, ${l.property}` },
      { label: 'Term', render: (l) => `${fmtDate(l.start_date)} – ${fmtDate(l.end_date)}` },
      { label: 'Monthly rent', align: 'end', render: (l) => money(l.monthly_rent) },
      { label: 'Status', render: (l) => statusBadge(l.status) },
    ], rows: leases.data })
    : h('p', { class: 'muted' }, 'No leases at your properties.');

  const appTable = apps.data.length ? dataTable({
    caption: `Applications of ${t.full_name}`,
    columns: [
      { label: 'Application', render: (a) => h('a', { href: `#/applications/${a.application_id}` }, `Application #${a.application_id}`) },
      { label: 'Unit', render: (a) => `${a.unit_number}, ${a.property}` },
      { label: 'Submitted', render: (a) => fmtDate(a.submitted_at) },
      { label: 'Status', render: (a) => statusBadge(a.status) },
    ], rows: apps.data })
    : h('p', { class: 'muted' }, 'No applications at your properties.');

  return h('div', null,
    pageHeader({ title: t.full_name, description: 'Tenant profile, leases and applications.',
      back: { href: listHref('/tenants'), label: 'Back to tenants' },
      breadcrumbs: [{ label: 'Tenants', href: listHref('/tenants') }, { label: t.full_name }] }),
    profile,
    h('div', { class: 'mt-8' }, section('Leases', leaseTable)),
    section('Applications', appTable));
}

export const routes = [
  { path: '/tenants', title: 'Tenants', roles: ROLES, nav: { label: 'Tenants', icon: 'users', group: 'leasing' }, render: renderList },
  { path: '/tenants/:id', title: 'Tenant', roles: ROLES, render: renderDetail },
];
