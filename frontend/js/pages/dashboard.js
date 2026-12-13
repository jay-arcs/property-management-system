import { get, qs } from '../api.js';
import { h, money, fmtDate, fmtDateTime, section, emptyState, dataTable, statusBadge, alertBox, monthLabel, avatar } from '../ui.js';
import { stackedBar, barChart, donutChart } from '../charts.js';
import { canAccess } from '../router.js';
import { icon } from '../icons.js';

const pathOf = (href) => String(href).split('?')[0];
const mayOpen = (href, user) => !!href && !!user && canAccess(pathOf(href), user);

// Counts a number up from zero once (visual only: screen readers get the final value; off for reduced motion)
function countUp(el, text) {
  const m = /^(\D*)([\d,]+(?:\.\d+)?)(\D*)$/.exec(text);
  const target = m ? Number(m[2].replace(/,/g, '')) : 0;
  if (!m || !target || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = text; return; }
  const [, pre, num, post] = m, dec = (num.split('.')[1] || '').length;
  const fmt = new Intl.NumberFormat('en-PH', { minimumFractionDigits: dec, maximumFractionDigits: dec, useGrouping: num.includes(',') });
  const start = performance.now();
  const step = (now) => {
    const p = Math.min(1, (now - start) / 700);
    el.textContent = p < 1 ? pre + fmt.format(target * (1 - Math.pow(1 - p, 3))) + post : text;
    if (p < 1) requestAnimationFrame(step);
  };
  el.textContent = pre + fmt.format(0) + post;
  requestAnimationFrame(step);
}

// A stat becomes a link only when its target page exists for this user's role.
// icon and tile pick the coloured tile; a warning or danger tone turns the tile amber or red; highlight uses the Midnight gradient.
const TONE_TILE = { danger: 'red', warn: 'amber' };
function statCard(user, { label, value, hint, href, tone, icon: ic = 'chart', tile = 'teal', highlight = false }) {
  const text = String(value), shown = h('span', { 'aria-hidden': 'true' });
  countUp(shown, text);
  const tileCls = highlight ? 'glass' : (tone && TONE_TILE[tone]) || tile;
  const body = [h('span', { class: `stat-icon tile-${tileCls}`, 'aria-hidden': 'true' }, icon(ic, { size: 22 })),
    h('p', { class: 'stat-value' }, shown, h('span', { class: 'sr-only' }, text)), h('p', { class: 'stat-label' }, label),
    hint ? h('p', { class: 'stat-hint' }, hint) : null];
  const cls = `stat-card${highlight ? ' card-highlight' : tone ? ' tone-' + tone : ''}`;
  return mayOpen(href, user) ? h('a', { class: cls, href: '#' + href }, body) : h('div', { class: cls }, body);
}
const stats = (user, items) => h('ul', { class: 'stat-grid' }, items.map((i) => h('li', null, statCard(user, i))));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const greeting = () => { const hr = new Date().getHours(); return hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening'; };

function unitsBlock(u, donut = false) {
  const segments = [
    { label: 'Occupied', value: u.occupied, cls: 'seg-1' }, { label: 'Vacant', value: u.vacant, cls: 'seg-2' },
    { label: 'Reserved', value: u.reserved, cls: 'seg-3' }, { label: 'Under maintenance', value: u.under_maintenance, cls: 'seg-4' }];
  return [stats(null, [
    { label: 'Total units', value: u.total, icon: 'door', tile: 'navy' },
    { label: 'Occupancy rate', value: `${u.occupancy_rate}%`, hint: `${u.occupied} of ${u.total} units occupied`, icon: 'chart', highlight: true },
    { label: 'Vacant units', value: u.vacant, icon: 'home', tile: 'blue' },
    { label: 'Reserved', value: u.reserved, icon: 'calendar', tile: 'violet' },
    { label: 'Under maintenance', value: u.under_maintenance, icon: 'wrench', tile: 'amber' }]),
  h('div', { class: 'card mt-4' }, donut && u.total
    ? donutChart({ label: 'Units by status', segments, center: `${u.occupancy_rate}%`, centerLabel: 'occupied' })
    : stackedBar({ label: 'Units by status', segments }))];
}

function collectionsBlock(rows) {
  const total = rows.reduce((s, r) => s + Number(r.billed) + Number(r.collected), 0);
  if (!total) return emptyState({ title: 'No billing activity yet', text: 'Billed and collected amounts for the last six months will appear here.', image: false });
  return h('div', { class: 'card' }, barChart({ title: 'Billed and collected, last 6 months', categories: rows.map((r) => monthLabel(r.month)),
    series: [{ name: 'Billed', values: rows.map((r) => Number(r.billed)), cls: 'bar-1' }, { name: 'Collected', values: rows.map((r) => Number(r.collected)), cls: 'bar-2' }] }));
}

const noProperties = () => emptyState({ title: 'No properties assigned yet', text: 'Ask an administrator to assign properties to your account.' });

const VIEWS = {
  'Property Manager'(u, d) {
    if (!d.portfolio.properties) return [noProperties()];
    return [
      section('Occupancy', ...unitsBlock(d.units, true)),
      section('Leases and applications', stats(u, [
        { label: 'Active leases', value: d.leases.Active, href: '/leases', icon: 'file', tile: 'teal' },
        { label: 'Expiring soon', value: d.leases.expiring_soon, hint: 'Within the warning period', href: '/leases?expiring=true', tone: d.leases.expiring_soon ? 'warn' : null, icon: 'clock', tile: 'gray' },
        { label: 'Pending applications', value: d.applications.Pending + d.applications['Under Review'], href: '/applications', icon: 'clipboard', tile: 'blue' },
        { label: 'Approved, awaiting lease', value: d.applications.Approved, href: '/applications', icon: 'checkCircle', tile: 'green' },
        { label: 'Leases awaiting approval', value: d.leases['Pending Approval'], href: '/leases', icon: 'edit', tile: 'violet' }])),
      section('Operations', stats(u, [
        { label: 'Open maintenance requests', value: d.maintenance.Pending + d.maintenance.Assigned + d.maintenance['In Progress'],
          hint: d.maintenance.urgent ? `${d.maintenance.urgent} urgent` : 'None urgent', href: '/maintenance', tone: d.maintenance.urgent ? 'danger' : null, icon: 'wrench', tile: 'blue' },
        { label: 'Waiting for assignment', value: d.maintenance.Pending, href: '/maintenance', icon: 'clock', tile: 'amber' },
        { label: 'Open complaints', value: d.open_complaints, href: '/complaints', icon: 'message', tile: 'rose' },
        { label: 'Inspections in 7 days', value: d.inspections_next_7_days, href: '/inspections', icon: 'search', tile: 'teal' }])),
      section('Overdue balances', stats(u, [
        { label: 'Overdue rent', value: money(d.overdue_rent.outstanding), hint: plural(d.overdue_rent.count, 'bill'), tone: d.overdue_rent.count ? 'danger' : null, href: '/billing?status=Overdue', icon: 'receipt', tile: 'gray' },
        { label: 'Overdue utilities', value: money(d.overdue_utilities.outstanding), hint: plural(d.overdue_utilities.count, 'bill'), tone: d.overdue_utilities.count ? 'danger' : null, href: '/billing?tab=utility&status=Overdue', icon: 'wallet', tile: 'gray' }])),
    ];
  },
  'Leasing Officer'(u, d) {
    if (!d.portfolio.properties) return [noProperties()];
    return [
      section('Availability', ...unitsBlock(d.units)),
      section('Applications', stats(u, [
        { label: 'Pending', value: d.applications.Pending, href: '/applications', icon: 'clipboard', tile: 'amber' },
        { label: 'Under review', value: d.applications['Under Review'], href: '/applications', icon: 'search', tile: 'blue' },
        { label: 'Approved, awaiting lease', value: d.applications.Approved, href: '/applications', icon: 'checkCircle', tile: 'green' }])),
      section('Leases', stats(u, [
        { label: 'Drafts', value: d.leases.Draft, href: '/leases', icon: 'edit', tile: 'gray' },
        { label: 'Awaiting manager approval', value: d.leases['Pending Approval'], href: '/leases', icon: 'clock', tile: 'violet' },
        { label: 'Active leases', value: d.leases.Active, href: '/leases', icon: 'file', tile: 'teal' },
        { label: 'Expiring soon', value: d.leases.expiring_soon, tone: d.leases.expiring_soon ? 'warn' : null, href: '/leases?expiring=true', icon: 'calendar', tile: 'gray' }])),
    ];
  },
  'Property Owner'(u, d) {
    if (!d.portfolio.properties) return [emptyState({ title: 'No properties linked to your account', text: 'Ask the Administrator to link your properties to you.' })];
    return [
      section('Portfolio', stats(u, [
        { label: 'Properties', value: d.portfolio.properties, href: '/properties', icon: 'building', tile: 'violet' }, { label: 'Buildings', value: d.portfolio.buildings, icon: 'home', tile: 'navy' },
        { label: 'Active leases', value: d.leases.active, icon: 'file', tile: 'teal' }, { label: 'Leases expiring soon', value: d.leases.expiring_soon, tone: d.leases.expiring_soon ? 'warn' : null, icon: 'calendar', tile: 'gray' }])),
      section('Occupancy', ...unitsBlock(d.units, true)),
      section('Rent collection', stats(u, [{ label: 'Overdue rent', value: money(d.overdue_rent.outstanding), hint: plural(d.overdue_rent.count, 'bill'), tone: d.overdue_rent.count ? 'danger' : null, icon: 'receipt', tile: 'gray' }]),
        h('div', { class: 'mt-4' }, collectionsBlock(d.collections))),
    ];
  },
  'Accountant'(u, d) {
    return [
      section('This month', stats(u, [
        { label: 'Billed', value: money(d.this_month.billed), icon: 'receipt', tile: 'navy' }, { label: 'Collected', value: money(d.this_month.collected), hint: `${plural(d.this_month.payments_recorded, 'payment')} recorded`, icon: 'wallet', tile: 'green' },
        { label: 'Total outstanding', value: money(d.outstanding_total), icon: 'chart', highlight: true }])),
      section('Overdue and unpaid', stats(u, [
        { label: 'Overdue rent', value: money(d.overdue_rent.outstanding), hint: plural(d.overdue_rent.count, 'bill'), tone: d.overdue_rent.count ? 'danger' : null, href: '/billing?status=Overdue', icon: 'receipt', tile: 'gray' },
        { label: 'Overdue utilities', value: money(d.overdue_utilities.outstanding), hint: plural(d.overdue_utilities.count, 'bill'), tone: d.overdue_utilities.count ? 'danger' : null, href: '/billing?tab=utility&status=Overdue', icon: 'wallet', tile: 'gray' },
        { label: 'Unpaid utility bills', value: money(d.unpaid_utilities.outstanding), hint: plural(d.unpaid_utilities.count, 'bill'), href: '/billing', icon: 'clock', tile: 'blue' }])),
      section('Collections', collectionsBlock(d.collections)),
    ];
  },
  'Tenant'(u, d) {
    const l = d.lease;
    return [
      section('Your home', l ? h('div', { class: 'card card-tint' }, h('dl', { class: 'kv' },
        h('div', null, h('dt', null, 'Unit'), h('dd', null, `${l.unit_number}, ${l.property}`)),
        h('div', null, h('dt', null, 'Monthly rent'), h('dd', null, money(l.monthly_rent))),
        h('div', null, h('dt', null, 'Lease ends'), h('dd', null, `${fmtDate(l.end_date)} (${l.days_left} days left)`))))
        : alertBox('info', 'You do not have an active lease yet. Once an application is approved and the lease is signed, it will appear here.')),
      section('Payments', stats(u, [
        { label: 'Rent balance', value: money(d.rent.outstanding), hint: d.rent.next_due ? `Next due ${fmtDate(d.rent.next_due)}` : 'Nothing due', tone: d.rent.overdue_count ? 'danger' : null, href: '/billing', icon: 'receipt', highlight: !d.rent.overdue_count },
        { label: 'Utility balance', value: money(d.utilities.outstanding), hint: plural(d.utilities.unpaid_count, 'unpaid bill'), href: '/billing', icon: 'wallet', tile: 'blue' }])),
      section('Requests', stats(u, [
        { label: 'Open maintenance requests', value: d.open_maintenance_requests, href: '/maintenance', icon: 'wrench', tile: 'amber' }, { label: 'Open complaints', value: d.open_complaints, href: '/complaints', icon: 'message', tile: 'rose' },
        { label: 'Open applications', value: d.open_applications, href: '/applications', icon: 'clipboard', tile: 'violet' }, { label: 'Unread notices', value: d.unread_notices, href: '/notices', icon: 'bell', tile: 'teal' }])),
    ];
  },
  'Maintenance Staff'(u, d) {
    return [section('Your work', stats(u, [
      { label: 'Assigned, not started', value: d.assigned_jobs.Assigned, href: '/maintenance', icon: 'clipboard', tile: 'amber' }, { label: 'In progress', value: d.assigned_jobs['In Progress'], href: '/maintenance', icon: 'wrench', tile: 'blue' },
      { label: 'Urgent jobs', value: d.assigned_jobs.urgent, tone: d.assigned_jobs.urgent ? 'danger' : null, href: '/maintenance', icon: 'alert', tile: 'gray' },
      { label: 'Inspections in 7 days', value: d.inspections_next_7_days, href: '/inspections', icon: 'search', tile: 'teal' }, { label: 'Unread notices', value: d.unread_notices, href: '/notices', icon: 'bell', tile: 'violet' }]))];
  },
  'Administrator'(u, d) {
    return [
      section('Accounts', stats(u, [{ label: 'Users', value: d.users.total, icon: 'users', tile: 'teal' }, { label: 'Active users', value: d.users.active, icon: 'checkCircle', tile: 'blue' }])),
      section('Security, last 24 hours', stats(u, [
        { label: 'Failed sign-ins', value: d.security_last_24h.failed_logins, tone: d.security_last_24h.failed_logins > 5 ? 'warn' : null, icon: 'key', tile: 'gray' },
        { label: 'Denied requests', value: d.security_last_24h.denied_requests, tone: d.security_last_24h.denied_requests ? 'warn' : null, icon: 'shield', tile: 'gray' },
        { label: 'Locked accounts', value: d.security_last_24h.locked_accounts, tone: d.security_last_24h.locked_accounts ? 'danger' : null, icon: 'lock', tile: 'gray' }])),
      section('Users by role', h('ul', { class: 'role-grid' }, d.users.by_role.map((r) => h('li', { class: 'role-card' }, avatar(r.role, r.role),
        h('div', null, h('p', { class: 'role-name' }, r.role), h('p', { class: 'muted' }, `${r.active} active of ${r.total}`)))))),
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
const allowedLinks = (user, role) => (QUICK[role] || []).filter(([, href]) => mayOpen(href, user));
// The first three links are buttons in the welcome banner; the rest stay in Quick links.
function welcome(user, role, first, actions) {
  const today = new Date().toLocaleDateString('en-PH', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  return h('section', { class: 'welcome', 'aria-labelledby': 'dash-title' },
    h('div', { class: 'welcome-who' }, avatar(user.name, user.role, 'lg'),
      h('div', null, h('p', { class: 'welcome-date' }, today),
        h('h1', { id: 'dash-title', tabindex: '-1' }, `${greeting()}${first ? ', ' + first : ''}`),
        h('p', null, DESCRIPTIONS[role]))),
    actions.length ? h('div', { class: 'welcome-actions' }, actions.map(([label, href, ic], i) =>
      h('a', { class: `btn ${i === 0 ? 'btn-primary' : 'btn-light'}`, href: '#' + href }, icon(ic, { size: 18 }), label))) : null);
}
function quickLinks(allowed) {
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
  const links = ready ? allowedLinks(ctx.user, d.role) : [];
  return h('div', { class: 'dashboard' },
    welcome(ctx.user, d.role, first, links.slice(0, 3)),
    ready && ATTENTION[d.role] ? attentionSection(ctx.user, ATTENTION[d.role](d)) : null,
    (view || (() => [emptyState({ title: 'No dashboard for your role' })]))(ctx.user, d),
    quickLinks(links.slice(3)));
}

export const routes = [{ path: '/dashboard', title: 'Dashboard', roles: null, nav: { label: 'Dashboard', icon: 'home', group: 'overview' }, render }];
