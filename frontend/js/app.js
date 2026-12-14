import { get, post, setCsrf } from './api.js';
import { h, toast, announce, loading, errorCard, clearListMemory, listHref, avatar, confirmDialog } from './ui.js';
import { icon } from './icons.js';
import { register, match, parseHash, go, canAccess, allRoutes } from './router.js';
import { renderLogin } from './pages/login.js';
import { routes as dashboardRoutes } from './pages/dashboard.js';
import { routes as propertyRoutes } from './pages/properties.js';
import { routes as applicationRoutes } from './pages/applications.js';
import { routes as leaseRoutes } from './pages/leases.js';
import { routes as tenantRoutes } from './pages/tenants.js';
import { routes as billingRoutes } from './pages/billing.js';
import { routes as maintenanceRoutes } from './pages/maintenance.js';
import { routes as complaintRoutes } from './pages/complaints.js';
import { routes as inspectionRoutes } from './pages/inspections.js';
import { routes as adminRoutes } from './pages/admin.js';
import { routes as registrationRoutes } from './pages/registrations.js';
import { routes as noticeRoutes } from './pages/notices.js';
import { routes as accountRoutes } from './pages/account.js';

register([...dashboardRoutes, ...propertyRoutes, ...applicationRoutes, ...leaseRoutes, ...tenantRoutes, ...billingRoutes, ...maintenanceRoutes, ...complaintRoutes, ...inspectionRoutes, ...adminRoutes, ...registrationRoutes, ...noticeRoutes, ...accountRoutes]);

const app = document.getElementById('app');
const state = { user: null, mustChange: false, unread: 0, returnTo: null,
  clearMustChange() { state.mustChange = false; renderNav(); } };
let shell = null, renderToken = 0, unreadTimer = null;
const mobile = window.matchMedia('(max-width: 899px)');
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } } };

// ---------------- login / logout ----------------
function showLogin(message) {
  stopUnreadPolling();
  shell = null;
  document.title = 'Sign in · Haven';
  app.replaceChildren(renderLogin({ message, onSuccess: onLoggedIn }));
  app.querySelector('input')?.focus();
}
function onLoggedIn(data) {
  clearListMemory();   // a new sign-in never reuses list filters saved earlier in this tab
  state.user = data.user; state.mustChange = !!data.mustChangePassword;
  const target = state.mustChange ? '/account' : (state.returnTo && state.returnTo !== '/login' ? state.returnTo : '/dashboard');
  state.returnTo = null;
  const before = location.hash;
  location.hash = '#' + target;
  if (location.hash === before) renderRoute();
  // Signing in with a recovery code uses one up: warn when only a few are left
  if (typeof data.recoveryCodesRemaining === 'number' && data.recoveryCodesRemaining <= 3) {
    const n = data.recoveryCodesRemaining;
    setTimeout(() => toast(`You have ${n} recovery code${n === 1 ? '' : 's'} left. Create new ones in Account.`, 'error'), 400);
  }
}
async function logout() {
  try { await post('/api/auth/logout'); } catch { /* already signed out */ }
  setCsrf(null); state.user = null; state.mustChange = false;
  clearListMemory();
  history.replaceState(null, '', location.pathname);
  showLogin('You have been signed out.');
}
window.addEventListener('session-expired', () => {
  if (!state.user) return;
  state.returnTo = parseHash().path; state.user = null; setCsrf(null);
  clearListMemory();
  showLogin('Your session has expired. Please sign in again.');
});

// ---------------- shell ----------------
// Menu groups (P3), in display order. Each route's nav entry names its group; the role filter (canAccess) is unchanged,
// and a group is only shown when the signed-in role has at least one item in it.
const NAV_GROUPS = [
  { id: 'overview', label: 'Overview' },
  { id: 'leasing', label: 'Properties and leasing' },
  { id: 'operations', label: 'Operations' },
  { id: 'finance', label: 'Finance' },
  { id: 'admin', label: 'Administration' },
];

function buildShell() {
  const nav = h('div', { class: 'nav-groups' });
  const sidebar = h('aside', { class: 'sidebar', id: 'sidebar' },
    h('div', { class: 'sidebar-head' },
      h('div', { class: 'brand' }, h('span', { class: 'brand-mark' }, icon('logo', { size: 22 })), h('span', { class: 'brand-text' }, 'Haven')),
      h('button', { type: 'button', class: 'icon-btn sidebar-close', 'aria-label': 'Close navigation', onClick: () => setDrawer(false) }, icon('x'))),
    h('nav', { 'aria-label': 'Main' }, nav),
    h('p', { class: 'sidebar-foot' }, 'Property Rental & Management'));

  const toggle = h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Toggle navigation', 'aria-controls': 'sidebar', 'aria-expanded': 'true', onClick: onToggle }, icon('menu'));
  const bellBadge = h('span', { class: 'badge-count', hidden: true });
  const bell = h('a', { class: 'icon-btn', href: '#/notices', 'aria-label': 'Notifications' }, icon('bell'), bellBadge);

  const userBtn = h('button', { type: 'button', class: 'user-btn', 'aria-expanded': 'false', 'aria-controls': 'user-panel', 'aria-label': `Account menu for ${state.user.name}` },
    avatar(state.user.name, state.user.role),
    h('span', { class: 'user-meta' }, state.user.name, h('small', null, state.user.role)), icon('chevronDown', { size: 16 }));
  const panel = h('div', { class: 'user-panel', id: 'user-panel', hidden: true },
    h('div', { class: 'who' }, avatar(state.user.name, state.user.role, 'lg'),
      h('div', { class: 'who-text' }, h('strong', null, state.user.name), h('div', { class: 'muted' }, state.user.email),
        h('span', { class: 'badge badge-neutral who-role' }, state.user.role))),
    h('a', { href: '#/account' }, icon('user', { size: 18 }), 'Account and password'),
    h('button', { type: 'button', onClick: () => confirmSignOut() }, icon('logout', { size: 18 }), 'Sign out'));
  const menu = h('div', { class: 'user-menu' }, userBtn, panel);
  const closeMenu = (refocus) => { panel.hidden = true; userBtn.setAttribute('aria-expanded', 'false'); if (refocus) userBtn.focus(); };
  userBtn.addEventListener('click', () => { const open = panel.hidden; panel.hidden = !open; userBtn.setAttribute('aria-expanded', String(open)); });
  document.addEventListener('click', (e) => { if (!menu.contains(e.target)) closeMenu(false); });
  panel.addEventListener('click', (e) => { if (e.target.closest('a,button')) closeMenu(false); });
  menu.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) { e.stopPropagation(); closeMenu(true); } });
  // Ask before signing out (an expired session still signs out without asking)
  async function confirmSignOut() {
    const ok = await confirmDialog({ title: 'Sign out?', message: 'You will need your password and authenticator code to sign in again.', confirmLabel: 'Sign out' });
    if (ok) logout(); else userBtn.focus();
  }

  const main = h('main', { id: 'main', tabindex: '-1' });
  const root = h('div', { class: 'shell', id: 'shell', 'data-collapsed': store.get('haven.collapsed') === 'true' ? 'true' : 'false', 'data-nav-open': 'false' },
    sidebar, h('div', { class: 'scrim', onClick: () => setDrawer(false) }),
    h('div', { class: 'main-col' }, h('header', { class: 'topbar' }, toggle, h('div', { class: 'topbar-spacer' }), bell, menu), main));
  app.replaceChildren(root);
  shell = { root, nav, main, toggle, bell, bellBadge };
  syncToggle();
  mobile.addEventListener('change', syncToggle);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && shell && shell.root.dataset.navOpen === 'true') { setDrawer(false); shell.toggle.focus(); } });
  renderNav();
  navTip(sidebar, nav);
  startUnreadPolling();
}

// Label bubble for the collapsed menu: shown beside an icon on hover or keyboard focus. It is placed on the page
// (position: fixed), so the scrolling sidebar does not cut it off. Screen readers already read the link's own label,
// so the bubble is hidden from them. Escape, scrolling, clicking or leaving the icon hides it.
function navTip(sidebar, nav) {
  document.querySelectorAll('.nav-tip').forEach((old) => old.remove());   // the frame can be built again after a new sign-in
  const tip = h('div', { class: 'nav-tip', 'aria-hidden': 'true' });
  document.body.append(tip);
  let current = null;
  const hide = () => { current = null; tip.classList.remove('is-visible'); };
  const show = (a) => {
    if (!shell || shell.root.dataset.collapsed !== 'true' || mobile.matches) return;
    const label = a.querySelector('.nav-label');
    if (!label) return;
    current = a;
    tip.textContent = label.textContent;
    const r = a.getBoundingClientRect();
    tip.style.top = `${r.top + r.height / 2}px`;
    tip.style.left = `${r.right + 12}px`;
    tip.classList.add('is-visible');
  };
  nav.addEventListener('mouseover', (e) => { const a = e.target.closest('a'); if (a && a !== current) show(a); });
  nav.addEventListener('mouseleave', hide);
  nav.addEventListener('focusin', (e) => { const a = e.target.closest('a'); if (a) show(a); });
  nav.addEventListener('focusout', hide);
  nav.addEventListener('click', hide);
  sidebar.addEventListener('scroll', hide, { passive: true });
  window.addEventListener('resize', hide);
  window.addEventListener('hashchange', hide);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && current) hide(); });
  shell.hideTip = hide;
}

function renderNav() {
  if (!shell) return;
  const items = state.mustChange ? [] : allRoutes().filter((r) => r.nav && canAccess(r.path, state.user));
  const known = new Set(NAV_GROUPS.map((g) => g.id));
  const groups = [...NAV_GROUPS, { id: 'other', label: 'More' }]
    .map((g) => ({ ...g, items: items.filter((r) => (known.has(r.nav.group) ? r.nav.group : 'other') === g.id) }))
    .filter((g) => g.items.length);
  shell.nav.replaceChildren(...groups.map((g) => {
    const hid = 'nav-h-' + g.id;
    return h('div', { class: 'nav-group' },
      h('p', { class: 'nav-heading', id: hid }, g.label),
      h('ul', { class: 'nav', 'aria-labelledby': hid }, g.items.map((r) => h('li', null,
        // No title attribute: the collapsed menu shows its own label bubble (navTip below) instead of the browser tooltip.
        h('a', { href: '#' + r.path, 'data-path': r.path }, icon(r.nav.icon), h('span', { class: 'nav-label' }, r.nav.label))))));
  }));
  markCurrent();
}
function markCurrent() {
  if (!shell) return;
  const { path } = parseHash();
  shell.nav.querySelectorAll('a').forEach((a) => {
    const p = a.dataset.path;
    if (path === p || path.startsWith(p + '/')) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
}
function setDrawer(open) {
  if (!shell) return;
  shell.root.dataset.navOpen = String(open);
  shell.toggle.setAttribute('aria-expanded', String(open));
  if (open) setTimeout(() => shell && shell.nav.querySelector('a')?.focus(), 60);   // after the drawer becomes visible
}
function syncToggle() {
  if (!shell) return;
  if (mobile.matches) { shell.root.dataset.navOpen = 'false'; shell.toggle.setAttribute('aria-expanded', 'false'); }
  else shell.toggle.setAttribute('aria-expanded', String(shell.root.dataset.collapsed !== 'true'));
}
function onToggle() {
  if (mobile.matches) setDrawer(shell.root.dataset.navOpen !== 'true');
  else {
    const collapsed = shell.root.dataset.collapsed !== 'true';
    if (shell.hideTip) shell.hideTip();
    shell.root.dataset.collapsed = String(collapsed);
    store.set('haven.collapsed', String(collapsed));
    shell.toggle.setAttribute('aria-expanded', String(!collapsed));
  }
}

// ---------------- unread badge ----------------
async function refreshUnread() {
  if (!state.user || !shell) return;
  try {
    const { unread } = await get('/api/notices/unread-count');
    shell.bellBadge.hidden = unread === 0;
    shell.bellBadge.textContent = unread > 99 ? '99+' : String(unread);
    shell.bell.setAttribute('aria-label', unread ? `Notifications, ${unread} unread` : 'Notifications');
  } catch { /* the badge is a convenience; ignore failures */ }
}
function startUnreadPolling() { stopUnreadPolling(); refreshUnread(); unreadTimer = setInterval(refreshUnread, 60000); }
function stopUnreadPolling() { if (unreadTimer) clearInterval(unreadTimer); unreadTimer = null; }
window.addEventListener('notices-changed', refreshUnread);

// ---------------- routing ----------------
const infoPage = (title, text, back) => errorCard({ kind: /denied/i.test(title) ? 'denied' : 'notFound', title, text, back });
// For a detail page such as /complaints/:id that could not be shown: a Back link to its list, only if this role may open that list.
function listBackFor(route) {
  if (!route || !route.path.includes('/:')) return null;
  const list = route.path.slice(0, route.path.indexOf('/:'));
  const listRoute = allRoutes().find((r) => r.path === list);
  if (!listRoute || !canAccess(list, state.user)) return null;
  return { href: listHref(list), label: 'Back to ' + listRoute.title.toLowerCase() };
}

async function renderRoute(opts = {}) {
  if (!state.user) { showLogin(); return; }
  if (!shell) buildShell();
  const token = ++renderToken;
  const { path, query } = parseHash();
  if (state.mustChange && path !== '/account') { go('/account'); return; }
  markCurrent();
  setDrawer(false);

  const found = match(path);
  let title = 'Page not found', content;
  if (!found) {
    content = infoPage('Page not found', 'That page does not exist or has moved.');
  } else if (found.route.roles && !found.route.roles.includes(state.user.role)) {
    title = 'Access denied';
    content = infoPage('Access denied', 'Your role does not have permission to open this page.');
  } else {
    title = found.route.title;
    if (!opts.quiet) shell.main.replaceChildren(loading());
    const ctx = { user: state.user, params: found.params, query, state, navigate: go, reload: () => renderRoute({ quiet: true }), setTitle: (t) => { title = t; } };
    try { content = await found.route.render(ctx); }
    catch (e) {
      if (e.status === 404) { title = 'Not found'; content = infoPage('Not found', 'We could not find what you were looking for. It may not exist, or you may not have access to it.', listBackFor(found.route)); }
      else if (e.status === 403) { title = 'Access denied'; content = infoPage('Access denied', e.message, listBackFor(found.route)); }
      else if (e.status === 401) return;   // session-expired handler shows the sign-in page
      else content = errorCard({ title: 'We could not load this page', text: e && e.message ? e.message : 'Please check your connection and try again.', retry: () => renderRoute(), back: listBackFor(found.route) });
    }
  }
  if (token !== renderToken || !state.user) return;
  shell.main.replaceChildren(content);
  document.title = `${title} · Haven`;
  if (!opts.quiet) {
    if (!opts.initial) {
      const h1 = shell.main.querySelector('h1');
      if (h1) { h1.setAttribute('tabindex', '-1'); h1.focus({ preventScroll: true }); }
      announce(`${title} page loaded`);
    }
    window.scrollTo(0, 0);
  }
}

window.addEventListener('hashchange', () => renderRoute());

document.querySelector('.skip-link').addEventListener('click', (e) => {
  e.preventDefault();
  const main = document.getElementById('main');
  if (main) main.focus();
});

(async function boot() {
  try {
    const me = await get('/api/auth/me');
    state.user = me.user; state.mustChange = !!me.mustChangePassword;
  } catch { state.user = null; }
  if (state.user) renderRoute({ initial: true }); else showLogin();
})();
