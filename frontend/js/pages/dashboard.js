import { get, qs } from '../api.js';
import { h, money, fmtDate, fmtDateTime, section, emptyState, dataTable, statusBadge, pageHeader, alertBox } from '../ui.js';
import { stackedBar, barChart } from '../charts.js';
import { canAccess } from '../router.js';
import { icon } from '../icons.js';

// CHANGED in P3: the access check looks at the path only. Before, a link with a filter ("/leases?expiring=true")
// never matched a route, so those cards were never links.
const pathOf = (href) => String(href).split('?')[0];
const mayOpen = (href, user) => !!href && !!user && canAccess(pathOf(href), user);

// A stat becomes a link only when its target page exists for this user's role
function statCard(user, { label, value, hint, href, tone }) {
  const body = [h('p', { class: 'stat-label' }, label), h('p', { class: 'stat-value' }, String(value)), hint ? h('p', { class: 'stat-hint' }, hint) : null];
  const cls = `stat-card${tone ? ' tone-' + tone : ''}`;
  return mayOpen(href, user) ? h('a', { class: cls, href: '#' + href }, body) : h('div', { class: cls }, body);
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
  h('div', { class: 'card mt-4' },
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
        { label: 'Overdue utilities', value: money(d.overdue_utilities.outstanding), hint: plural(d.overdue_utilities.count, 'bill'), tone: d.overdue_utilities.count ? 'danger' : null, href: '/billing?tab=utility&status=Overdue' }])),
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
        h('div', { class: 'mt-4' }, collectionsBlock(d.collections))),
    ];
  },
  'Accountant'(u, d) {
    return [
      section('This month', stats(u, [
        { label: 'Billed', value: money(d.this_month.billed) }, { label: 'Collected', value: money(d.this_month.collected), hint: `${plural(d.this_month.payments_recorded, 'payment')} recorded` },
        { label: 'Total outstanding', value: money(d.outstanding_total) }])),
      section('Overdue and unpaid', stats(u, [
        { label: 'Overdue rent', value: money(d.overdue_rent.outstanding), hint: plural(d.overdue_rent.count, 'bill'), tone: d.overdue_rent.count ? 'danger' : null, href: '/billing?status=Overdue' },
        { label: 'Overdue utilities', value: money(d.overdue_utilities.outstanding), hint: plural(d.overdue_utilities.count, 'bill'), tone: d.overdue_utilities.count ? 'danger' : null, href: '/billing?tab=utility&status=Overdue' },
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

// ======================= P3: "Needs your attention" and quick links =======================
// Built ONLY from the /api/dashboard data the server already sends to each role (no new requests, nothing extra shown).
// An item appears only when its count is above zero. Its link appears only when the role may open the page.
const n = (v) => Number(v) || 0;
const q = (path, params) => path + qs(params);
const ATTENTION = {
  'Property Manager': (d) => [
    { tone: 'danger', count: d.maintenance.urgent, text: (c) => `urgent maintenance request${c === 1 ? '' : 's'} still open`, href: q('/maintenance', { priority: 'Urgent', open: 'true' }) },
    { tone: 'danger', count: d.overdue_rent.count, text: (c) => `overdue rent bill${c === 1 ? '' : 's'} (${money(d.overdue_rent.outstanding)})`, href: q('/billing', { status: 'Overdue' }) },
    { tone: 'danger', count: d.overdue_utilities.count, text: (c) => `overdue utility bill${c === 1 ? '' : 's'} (${money(d.overdue_utilities.outstanding)})`, href: q('/billing', { tab: 'utility', status: 'Overdue' }) },
    { tone: 'warn', count: d.leases['Pending Approval'], text: (c) => `lease${c === 1 ? '' : 's'} waiting for your approval`, href: q('/leases', { status: 'Pending Approval' }) },
    { tone: 'warn', count: d.maintenance.Pending, text: (c) => `maintenance request${c === 1 ? '' : 's'} waiting for assignment`, href: q('/maintenance', { status: 'Pending' }) },
    { tone: 'warn', count: d.leases.expiring_soon, text: (c) => `lease${c === 1 ? '' : 's'} expiring soon`, href: q('/leases', { expiring: 'true' }) },
    { tone: 'info', count: d.applications.Pending + d.applications['Under Review'], text: (c) => `application${c === 1 ? '' : 's'} to review`, href: '/applications' },
    { tone: 'info', count: d.applications.Approved, text: (c) => `approved application${c === 1 ? '' : 's'} waiting for a lease`, href: q('/applications', { status: 'Approved' }) },
    { tone: 'info', count: d.open_complaints, text: (c) => `open complaint${c === 1 ? '' : 's'}`, href: '/complaints' },
  ],
  'Leasing Officer': (d) => [
    { tone: 'warn', count: d.applications.Pending, text: (c) => `new application${c === 1 ? '' : 's'} to review`, href: q('/applications', { status: 'Pending' }) },
    { tone: 'warn', count: d.applications.Approved, text: (c) => `approved application${c === 1 ? '' : 's'} waiting for a lease`, href: q('/applications', { status: 'Approved' }) },
    { tone: 'warn', count: d.leases.expiring_soon, text: (c) => `lease${c === 1 ? '' : 's'} expiring soon`, href: q('/leases', { expiring: 'true' }) },
    { tone: 'info', count: d.applications['Under Review'], text: (c) => `application${c === 1 ? '' : 's'} under review`, href: q('/applications', { status: 'Under Review' }) },
    { tone: 'info', count: d.leases.Draft, text: (c) => `draft lease${c === 1 ? '' : 's'} to finish and submit`, href: q('/leases', { status: 'Draft' }) },
  ],
  'Property Owner': (d) => [
    { tone: 'danger', count: d.overdue_rent.count, text: (c) => `overdue rent bill${c === 1 ? '' : 's'} (${money(d.overdue_rent.outstanding)})` },
    { tone: 'warn', count: d.leases.expiring_soon, text: (c) => `lease${c === 1 ? '' : 's'} expiring soon`, href: q('/leases', { expiring: 'true' }) },
  ],
  'Accountant': (d) => [
    { tone: 'danger', count: d.overdue_rent.count, text: (c) => `overdue rent bill${c === 1 ? '' : 's'} (${money(d.overdue_rent.outstanding)})`, href: q('/billing', { status: 'Overdue' }) },
    { tone: 'danger', count: d.overdue_utilities.count, text: (c) => `overdue utility bill${c === 1 ? '' : 's'} (${money(d.overdue_utilities.outstanding)})`, href: q('/billing', { tab: 'utility', status: 'Overdue' }) },
  ],
  'Tenant': (d) => [
    { tone: 'danger', count: d.rent.overdue_count, text: (c) => `overdue rent bill${c === 1 ? '' : 's'}`, href: q('/billing', { status: 'Overdue' }) },
    { tone: 'warn', count: !d.rent.overdue_count && n(d.rent.outstanding) > 0 && d.rent.next_due ? 1 : 0,
      label: () => `Rent of ${money(d.rent.outstanding)} is due on ${fmtDate(d.rent.next_due)}`, href: '/billing' },
    { tone: 'warn', count: d.utilities.unpaid_count, text: (c) => `unpaid utility bill${c === 1 ? '' : 's'} (${money(d.utilities.outstanding)})`, href: q('/billing', { tab: 'utility' }) },
    { tone: 'info', count: d.unread_notices, text: (c) => `unread notice${c === 1 ? '' : 's'}`, href: q('/notices', { unread: 'true' }) },
    { tone: 'info', count: d.lease ? 0 : d.open_applications, text: (c) => `application${c === 1 ? '' : 's'} in progress`, href: '/applications' },
  ],
  'Maintenance Staff': (d) => [
    { tone: 'danger', count: d.assigned_jobs.urgent, text: (c) => `urgent job${c === 1 ? '' : 's'}`, href: q('/maintenance', { priority: 'Urgent', open: 'true' }) },
    { tone: 'warn', count: d.assigned_jobs.Assigned, text: (c) => `assigned job${c === 1 ? '' : 's'} not started yet`, href: q('/maintenance', { status: 'Assigned' }) },
    { tone: 'info', count: d.inspections_next_7_days, text: (c) => `inspection${c === 1 ? '' : 's'} in the next 7 days`, href: q('/inspections', { status: 'Scheduled' }) },
    { tone: 'info', count: d.unread_notices, text: (c) => `unread notice${c === 1 ? '' : 's'}`, href: q('/notices', { unread: 'true' }) },
  ],
  'Administrator': (d) => [
    { tone: 'danger', count: d.security_last_24h.locked_accounts, text: (c) => `locked account${c === 1 ? '' : 's'}`, href: '/admin/users' },
    { tone: 'warn', count: d.security_last_24h.failed_logins > 5 ? d.security_last_24h.failed_logins : 0, text: () => 'failed sign-ins in the last 24 hours', href: q('/admin/audit', { action: 'LOGIN_FAILED' }) },
    { tone: 'warn', count: d.security_last_24h.denied_requests, text: (c) => `denied request${c === 1 ? '' : 's'} in the last 24 hours`, href: q('/admin/audit', { outcome: 'DENIED' }) },
  ],
};

const TONE = { danger: { icon: 'alert', word: 'Urgent' }, warn: { icon: 'clock', word: 'To do' }, info: { icon: 'info', word: 'For your information' } };
function attentionSection(user, items) {
  const order = ['danger', 'warn', 'info'];
  const shown = items.filter((i) => n(i.count) > 0).sort((a, b) => order.indexOf(a.tone) - order.indexOf(b.tone));
  if (!shown.length) return section('Needs your attention', alertBox('success', 'Nothing needs your attention right now.'));
  return section('Needs your attention', h('ul', { class: 'attention-list' }, shown.map((i) => {
    const t = TONE[i.tone];
    const words = i.label ? [h('span', { class: 'attention-text' }, i.label())]
      : [h('strong', { class: 'attention-count' }, String(i.count)), ' ', h('span', { class: 'attention-text' }, i.text(n(i.count)))];
    // The tone is said in words too (screen readers and forced-colours mode do not rely on the colour).
    const body = [h('span', { class: 'attention-icon', 'aria-hidden': 'true' }, icon(t.icon, { size: 18 })),
      h('span', { class: 'attention-body' }, h('span', { class: 'sr-only' }, t.word + ': '), ...words)];
    return h('li', null, mayOpen(i.href, user)
      ? h('a', { class: `attention-item tone-${i.tone}`, href: '#' + i.href }, ...body, icon('chevronR', { size: 16 }))
      : h('div', { class: `attention-item tone-${i.tone}` }, ...body));
  })));
}

// Quick links: the role's most used pages. A link is shown only when the role may open it (same rule as the menu).
const QUICK = {
  'Administrator': [['Users', '/admin/users', 'users'], ['Registrations', '/admin/registrations', 'clipboard'], ['Property access', '/admin/staff', 'building'], ['Audit log', '/admin/audit', 'shield']],
  'Property Owner': [['Properties', '/properties', 'building'], ['Leases', '/leases', 'file']],
  'Property Manager': [['Applications', '/applications', 'clipboard'], ['Leases', '/leases', 'file'], ['Tenants', '/tenants', 'users'], ['Maintenance', '/maintenance', 'wrench'], ['Inspections', '/inspections', 'search'], ['Notices', '/notices', 'bell']],
  'Leasing Officer': [['Available units', '/available-units', 'door'], ['Applications', '/applications', 'clipboard'], ['Leases', '/leases', 'file'], ['Tenants', '/tenants', 'users']],
  'Accountant': [['Rent bills', '/billing', 'receipt'], ['Payments', q('/billing', { tab: 'payments' }), 'receipt'], ['Reports', '/reports', 'chart']],
  'Maintenance Staff': [['My jobs', '/maintenance', 'wrench'], ['Inspections', '/inspections', 'search'], ['Notices', '/notices', 'bell']],
  'Tenant': [['Bills and payments', '/billing', 'receipt'], ['My lease', '/leases', 'file'], ['Report a problem', '/maintenance', 'wrench'], ['Complaints', '/complaints', 'message'], ['Find a unit', '/available-units', 'door']],
};
function quickLinks(user, links) {
  const allowed = links.filter(([, href]) => mayOpen(href, user));
  if (!allowed.length) return null;
  return section('Quick links', h('ul', { class: 'quick-links' }, allowed.map(([label, href, ic]) =>
    h('li', null, h('a', { class: 'quick-link', href: '#' + href }, icon(ic, { size: 20 }), h('span', null, label))))));
}

// Staff roles without any property see only the "no properties" message (as before P3).
const NEEDS_PROPERTIES = ['Property Manager', 'Leasing Officer', 'Property Owner'];

async function render(ctx) {
  const d = await get('/api/dashboard');
  const first = (ctx.user.name || '').split(' ')[0];
  ctx.setTitle('Dashboard');
  const view = VIEWS[d.role];
  const ready = !!view && !(NEEDS_PROPERTIES.includes(d.role) && !(d.portfolio && d.portfolio.properties));
  return h('div', { class: 'dashboard' },
    pageHeader({ title: `${greeting()}${first ? ', ' + first : ''}`, description: DESCRIPTIONS[d.role] }),
    ready && ATTENTION[d.role] ? attentionSection(ctx.user, ATTENTION[d.role](d)) : null,
    (view || (() => [emptyState({ title: 'No dashboard for your role' })]))(ctx.user, d),
    ready ? quickLinks(ctx.user, QUICK[d.role] || []) : null);
}

export const routes = [{ path: '/dashboard', title: 'Dashboard', roles: null, nav: { label: 'Dashboard', icon: 'home', group: 'overview' }, render }];
