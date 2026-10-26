import { get } from '../api.js';
import { h, money, fmtDate, fmtDateTime, section, emptyState, dataTable, statusBadge, pageHeader, alertBox } from '../ui.js';
import { stackedBar, barChart } from '../charts.js';
import { canAccess } from '../router.js';

// A stat becomes a link only when its target page exists for this user's role
function statCard(user, { label, value, hint, href, tone }) {
  const body = [h('p', { class: 'stat-label' }, label), h('p', { class: 'stat-value' }, String(value)), hint ? h('p', { class: 'stat-hint' }, hint) : null];
  const cls = `stat-card${tone ? ' tone-' + tone : ''}`;
  return href && canAccess(href, user) ? h('a', { class: cls, href: '#' + href }, body) : h('div', { class: cls }, body);
}
const stats = (user, items) => h('ul', { class: 'stat-grid' }, items.map((i) => h('li', null, statCard(user, i))));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const monthLabel = (ym) => { const [y, m] = ym.split('-'); return new Date(+y, +m - 1, 1).toLocaleDateString('en-PH', { month: 'short', year: '2-digit' }); };
const greeting = () => { const hr = new Date().getHours(); return hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening'; };

function unitsBlock(u) {
  return [stats(null, [
    { label: 'Total units', value: u.total },
    { label: 'Occupancy rate', value: `${u.occupancy_rate}%`, hint: `${u.occupied} of ${u.total} units occupied` },
    { label: 'Vacant units', value: u.vacant },
    { label: 'Reserved', value: u.reserved },
    { label: 'Under maintenance', value: u.under_maintenance }]),
  h('div', { class: 'card', style: 'margin-top:1rem' },
    stackedBar({ label: 'Units by status', segments: [
      { label: 'Occupied', value: u.occupied, cls: 'seg-1' }, { label: 'Vacant', value: u.vacant, cls: 'seg-2' },
      { label: 'Reserved', value: u.reserved, cls: 'seg-3' }, { label: 'Under maintenance', value: u.under_maintenance, cls: 'seg-4' }] }))];
}

function collectionsBlock(rows) {
  const total = rows.reduce((s, r) => s + Number(r.billed) + Number(r.collected), 0);
  if (!total) return emptyState({ title: 'No billing activity yet', text: 'Billed and collected amounts for the last six months will appear here.' });
  return h('div', { class: 'card' }, barChart({ title: 'Billed and collected, last 6 months', categories: rows.map((r) => monthLabel(r.month)),
    series: [{ name: 'Billed', values: rows.map((r) => Number(r.billed)), cls: 'bar-1' }, { name: 'Collected', values: rows.map((r) => Number(r.collected)), cls: 'bar-2' }] }));
}

const noProperties = () => emptyState({ title: 'No properties assigned yet', text: 'Ask an administrator to assign properties to your account.' });

const VIEWS = {
  'Property Manager'(u, d) {
    if (!d.portfolio.properties) return [noProperties()];
    return [
      section('Occupancy', ...unitsBlock(d.units)),
      section('Leases and applications', stats(u, [
        { label: 'Active leases', value: d.leases.Active, href: '/leases' },
        { label: 'Expiring soon', value: d.leases.expiring_soon, hint: 'Within the warning period', href: '/leases?expiring=true', tone: d.leases.expiring_soon ? 'warn' : null },
        { label: 'Pending applications', value: d.applications.Pending + d.applications['Under Review'], href: '/applications' },
        { label: 'Approved, awaiting lease', value: d.applications.Approved, href: '/applications' },
        { label: 'Leases awaiting approval', value: d.leases['Pending Approval'], href: '/leases' }])),
      section('Operations', stats(u, [
        { label: 'Open maintenance requests', value: d.maintenance.Pending + d.maintenance.Assigned + d.maintenance['In Progress'],
          hint: d.maintenance.urgent ? `${d.maintenance.urgent} urgent` : 'None urgent', href: '/maintenance', tone: d.maintenance.urgent ? 'danger' : null },
        { label: 'Waiting for assignment', value: d.maintenance.Pending, href: '/maintenance' },
        { label: 'Open complaints', value: d.open_complaints, href: '/complaints' },
        { label: 'Inspections in 7 days', value: d.inspections_next_7_days, href: '/inspections' }])),
      section('Overdue balances', stats(u, [
        { label: 'Overdue rent', value: money(d.overdue_rent.outstanding), hint: plural(d.overdue_rent.count, 'bill'), tone: d.overdue_rent.count ? 'danger' : null, href: '/billing?status=Overdue' },
        { label: 'Overdue utilities', value: money(d.overdue_utilities.outstanding), hint: plural(d.overdue_utilities.count, 'bill'), tone: d.overdue_utilities.count ? 'danger' : null, href: '/billing?status=Overdue' }])),
    ];
  },
  'Leasing Officer'(u, d) {
    if (!d.portfolio.properties) return [noProperties()];
    return [
      section('Availability', ...unitsBlock(d.units)),
      section('Applications', stats(u, [
        { label: 'Pending', value: d.applications.Pending, href: '/applications' },
        { label: 'Under review', value: d.applications['Under Review'], href: '/applications' },
        { label: 'Approved, awaiting lease', value: d.applications.Approved, href: '/applications' }])),
      section('Leases', stats(u, [
        { label: 'Drafts', value: d.leases.Draft, href: '/leases' },
        { label: 'Awaiting manager approval', value: d.leases['Pending Approval'], href: '/leases' },
        { label: 'Active leases', value: d.leases.Active, href: '/leases' },
        { label: 'Expiring soon', value: d.leases.expiring_soon, tone: d.leases.expiring_soon ? 'warn' : null, href: '/leases?expiring=true' }])),
    ];
  },
  'Property Owner'(u, d) {
    if (!d.portfolio.properties) return [emptyState({ title: 'No properties linked to your account', text: 'Ask the property manager to link your properties to you.' })];
    return [
      section('Portfolio', stats(u, [
        { label: 'Properties', value: d.portfolio.properties, href: '/properties' }, { label: 'Buildings', value: d.portfolio.buildings },
        { label: 'Active leases', value: d.leases.active }, { label: 'Leases expiring soon', value: d.leases.expiring_soon, tone: d.leases.expiring_soon ? 'warn' : null }])),
      section('Occupancy', ...unitsBlock(d.units)),
      section('Rent collection', stats(u, [{ label: 'Overdue rent', value: money(d.overdue_rent.outstanding), hint: plural(d.overdue_rent.count, 'bill'), tone: d.overdue_rent.count ? 'danger' : null }]),
        h('div', { style: 'margin-top:1rem' }, collectionsBlock(d.collections))),
    ];
  },
  'Accountant'(u, d) {
    return [
      section('This month', stats(u, [
        { label: 'Billed', value: money(d.this_month.billed) }, { label: 'Collected', value: money(d.this_month.collected), hint: `${plural(d.this_month.payments_recorded, 'payment')} recorded` },
        { label: 'Total outstanding', value: money(d.outstanding_total) }])),
      section('Overdue and unpaid', stats(u, [
        { label: 'Overdue rent', value: money(d.overdue_rent.outstanding), hint: plural(d.overdue_rent.count, 'bill'), tone: d.overdue_rent.count ? 'danger' : null, href: '/billing?status=Overdue' },
        { label: 'Overdue utilities', value: money(d.overdue_utilities.outstanding), hint: plural(d.overdue_utilities.count, 'bill'), tone: d.overdue_utilities.count ? 'danger' : null, href: '/billing?status=Overdue' },
        { label: 'Unpaid utility bills', value: money(d.unpaid_utilities.outstanding), hint: plural(d.unpaid_utilities.count, 'bill'), href: '/billing' }])),
      section('Collections', collectionsBlock(d.collections)),
    ];
  },
  'Tenant'(u, d) {
    const l = d.lease;
    return [
      section('Your home', l ? h('div', { class: 'card' }, h('dl', { class: 'kv' },
        h('div', null, h('dt', null, 'Unit'), h('dd', null, `${l.unit_number}, ${l.property}`)),
        h('div', null, h('dt', null, 'Monthly rent'), h('dd', null, money(l.monthly_rent))),
        h('div', null, h('dt', null, 'Lease ends'), h('dd', null, `${fmtDate(l.end_date)} (${l.days_left} days left)`))))
        : alertBox('info', 'You do not have an active lease yet. Once an application is approved and the lease is signed, it will appear here.')),
      section('Payments', stats(u, [
        { label: 'Rent balance', value: money(d.rent.outstanding), hint: d.rent.next_due ? `Next due ${fmtDate(d.rent.next_due)}` : 'Nothing due', tone: d.rent.overdue_count ? 'danger' : null, href: '/billing' },
        { label: 'Utility balance', value: money(d.utilities.outstanding), hint: plural(d.utilities.unpaid_count, 'unpaid bill'), href: '/billing' }])),
      section('Requests', stats(u, [
        { label: 'Open maintenance requests', value: d.open_maintenance_requests, href: '/maintenance' }, { label: 'Open complaints', value: d.open_complaints, href: '/complaints' },
        { label: 'Open applications', value: d.open_applications, href: '/applications' }, { label: 'Unread notices', value: d.unread_notices, href: '/notices' }])),
    ];
  },
  'Maintenance Staff'(u, d) {
    return [section('Your work', stats(u, [
      { label: 'Assigned, not started', value: d.assigned_jobs.Assigned, href: '/maintenance' }, { label: 'In progress', value: d.assigned_jobs['In Progress'], href: '/maintenance' },
      { label: 'Urgent jobs', value: d.assigned_jobs.urgent, tone: d.assigned_jobs.urgent ? 'danger' : null, href: '/maintenance' },
      { label: 'Inspections in 7 days', value: d.inspections_next_7_days, href: '/inspections' }, { label: 'Unread notices', value: d.unread_notices, href: '/notices' }]))];
  },
  'Administrator'(u, d) {
    return [
      section('Accounts', stats(u, [{ label: 'Users', value: d.users.total }, { label: 'Active users', value: d.users.active }])),
      section('Security, last 24 hours', stats(u, [
        { label: 'Failed sign-ins', value: d.security_last_24h.failed_logins, tone: d.security_last_24h.failed_logins > 5 ? 'warn' : null },
        { label: 'Denied requests', value: d.security_last_24h.denied_requests, tone: d.security_last_24h.denied_requests ? 'warn' : null },
        { label: 'Locked accounts', value: d.security_last_24h.locked_accounts, tone: d.security_last_24h.locked_accounts ? 'danger' : null }])),
      section('Users by role', dataTable({ caption: 'Users by role', columns: [{ label: 'Role', key: 'role' }, { label: 'Active', key: 'active', align: 'end' }, { label: 'Total', key: 'total', align: 'end' }], rows: d.users.by_role })),
      section('Recent activity', d.recent_activity.length
        ? dataTable({ caption: 'Recent activity', columns: [{ label: 'When', render: (r) => fmtDateTime(r.occurred_at) }, { label: 'Who', render: (r) => r.actor_name || 'System / anonymous' },
          { label: 'Action', key: 'action' }, { label: 'Outcome', render: (r) => statusBadge(r.outcome) }], rows: d.recent_activity })
        : emptyState({ title: 'No activity yet' })),
    ];
  },
};

const DESCRIPTIONS = {
  'Property Manager': 'Here is how your properties are doing today.', 'Leasing Officer': 'Applications, availability and leases at a glance.',
  'Property Owner': 'A summary of your properties.', 'Accountant': 'Billing and collections for your properties.',
  'Tenant': 'Your rent, requests and notices.', 'Maintenance Staff': 'Your assigned work.', 'Administrator': 'Accounts and security overview.',
};

async function render(ctx) {
  const d = await get('/api/dashboard');
  const first = (ctx.user.name || '').split(' ')[0];
  ctx.setTitle('Dashboard');
  return h('div', null,
    pageHeader({ title: `${greeting()}${first ? ', ' + first : ''}`, description: DESCRIPTIONS[d.role] }),
    (VIEWS[d.role] || (() => [emptyState({ title: 'No dashboard for your role' })]))(ctx.user, d));
}

export const routes = [{ path: '/dashboard', title: 'Dashboard', roles: null, nav: { label: 'Dashboard', icon: 'home' }, render }];
