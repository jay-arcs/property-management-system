import { icon } from './icons.js';
import { ApiError, qs } from './api.js';
import { go } from './router.js';

let counter = 0;
export const nextId = (p = 'id') => `${p}-${++counter}`;

function appendAll(el, kids) {
  for (const c of kids.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
}
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  let deferredValue;
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'value') deferredValue = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  appendAll(el, kids);
  if (deferredValue !== undefined) el.value = deferredValue;   // after <option>s exist
  return el;
}

// ---------- formatting ----------
const moneyFmt = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' });
export const money = (v) => (v === null || v === undefined || v === '' ? '—' : moneyFmt.format(Number(v)));
export function fmtDate(v) {
  if (!v) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(v);
  return d.toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' });
}
export const fmtDateTime = (v) => (v ? new Date(v).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

// ---------- small shared helpers (P4: were copied in several pages) ----------
// Picklist options where the stored value and the shown label are the same text.
export const opts = (list) => list.map((v) => ({ value: v, label: v }));
// Today's date in the browser's own time zone, as YYYY-MM-DD (the format of date inputs).
export const localToday = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
// "2026-10" -> "Oct 26", for chart labels (billing reports and the dashboard).
export const monthLabel = (ym) => { const [y, m] = ym.split('-'); return new Date(+y, +m - 1, 1).toLocaleDateString('en-PH', { month: 'short', year: '2-digit' }); };
// Removes all spaces, for example from an authenticator code typed as "123 456".
export const stripSpaces = (v) => String(v || '').replace(/\s+/g, '');
// A value in the activity history: empty becomes "none", long text is cut to 80 characters.
export const shortValue = (v) => { const s = v === null || v === undefined || v === '' ? 'none' : String(v); return s.length > 80 ? s.slice(0, 77) + '…' : s; };

const TONES = {
  success: ['Paid', 'Active', 'Approved', 'Completed', 'Resolved', 'Occupied', 'Available', 'Held'],
  warn: ['Pending', 'Pending Approval', 'Under Review', 'Assigned', 'Reserved', 'Scheduled', 'Partially Paid', 'Unpaid', 'Unread', 'Not received', 'Partially received'],
  danger: ['Overdue', 'Rejected', 'Terminated', 'Urgent', 'Failed', 'Denied', 'FAILURE', 'DENIED', 'Locked'],
  info: ['In Progress', 'Open', 'Vacant', 'High', 'Partly returned'],
};
const TONE_ICON = { success: 'checkCircle', warn: 'clock', danger: 'alert', info: 'info', neutral: 'minus' };
export function statusBadge(status) {
  const tone = Object.keys(TONES).find((t) => TONES[t].includes(status)) || 'neutral';
  return h('span', { class: `badge badge-${tone}` }, icon(TONE_ICON[tone], { size: 14 }), status);
}

const LIST_KEY = 'haven.list:';
const tabStore = {
  get: (k) => { try { return sessionStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { sessionStorage.setItem(k, v); } catch { /* storage unavailable: Back uses the plain list */ } },
};
const LIST_PATHS = new Set(['/applications', '/complaints', '/maintenance', '/leases', '/inspections', '/properties', '/admin/registrations', '/tenants']);
// Valid = exactly the list path, optionally followed by "?" and a plain query string (no "#", spaces, quotes or angle brackets).
function validListUrl(listPath, v) {
  if (typeof v !== 'string' || v.length > 500) return false;
  if (v === listPath) return true;
  return v.startsWith(listPath + '?') && /^[A-Za-z0-9\-._~%+=&*]*$/.test(v.slice(listPath.length + 1));   // the characters URLSearchParams produces
}
export function rememberList(listPath) {
  if (!LIST_PATHS.has(listPath)) return;
  const raw = location.hash.slice(1);
  if (raw.split('?')[0] !== listPath) return;           // only the list itself is remembered
  if (validListUrl(listPath, raw)) tabStore.set(LIST_KEY + listPath, raw);
}
export function listHref(listPath) {
  const v = tabStore.get(LIST_KEY + listPath);
  return '#' + (LIST_PATHS.has(listPath) && validListUrl(listPath, v) ? v : listPath);
}
export function clearListMemory() {
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith(LIST_KEY)) sessionStorage.removeItem(k);
    }
  } catch { /* storage unavailable */ }
}
// The standard Back button: an arrow icon to the parent page, top-left beside the breadcrumb. label is the tooltip.
export function backButton(href, label) {
  return h('a', { class: 'icon-btn icon-btn-bordered back-btn', href, 'aria-label': 'Go back', title: label || 'Go back' }, icon('arrowLeft', { size: 20 }));
}

// status (optional): a badge, or a list of badges, shown beside the title on detail pages.
export function pageHeader({ title, description, actions, breadcrumbs, back, status }) {
  const all = (actions || []).filter(Boolean);
  const crumbs = breadcrumbs && h('nav', { class: 'breadcrumb', 'aria-label': 'Breadcrumb' },
    h('ol', null, breadcrumbs.map((b, i) => {
      const last = i === breadcrumbs.length - 1;
      return h('li', last ? { 'aria-current': 'page', title: String(b.label) } : null, b.href ? h('a', { href: b.href }, b.label) : b.label);
    })));
  return h('header', { class: 'page-header' },
    h('div', null,
      back || crumbs ? h('div', { class: 'page-top' }, back ? backButton(back.href, back.label) : null, crumbs) : null,
      status
        ? h('div', { class: 'page-title' }, h('h1', { tabindex: '-1' }, title),
            h('span', { class: 'page-status' }, h('span', { class: 'sr-only' }, 'Status: '), status))
        : h('h1', { tabindex: '-1' }, title),
      description && h('p', null, description)),
    all.length ? h('div', { class: 'page-actions' }, all) : null);
}
// No text: skeleton placeholders for a whole page. With text: a spinner and the text (small inline waits).
export function loading(text) {
  if (text) return h('div', { class: 'loading', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', null, text));
  const sk = (cls) => h('span', { class: `sk ${cls}` });
  return h('div', { class: 'skeleton', role: 'status' }, h('span', { class: 'sr-only' }, 'Loading…'),
    h('div', { class: 'skeleton', 'aria-hidden': 'true' }, sk('sk-title'), sk('sk-line'),
      h('div', { class: 'sk-cards' }, [1, 2, 3, 4].map(() => sk('sk-card'))),
      h('div', { class: 'sk-rows' }, [1, 2, 3, 4, 5].map(() => sk('sk-row')))));
}

// Table spacing (S6): 'comfortable' or 'compact', saved in this browser
const DENSITY_KEY = 'haven.density';
export function getDensity() { try { return localStorage.getItem(DENSITY_KEY) === 'compact' ? 'compact' : 'comfortable'; } catch { return 'comfortable'; } }
export function setDensity(v) {
  const d = v === 'compact' ? 'compact' : 'comfortable';
  try { localStorage.setItem(DENSITY_KEY, d); } catch { /* storage unavailable: applies to this visit only */ }
  document.documentElement.dataset.density = d;
}
document.documentElement.dataset.density = getDensity();

// Opens the browser's print dialog (print styles hide the menus and buttons)
export function printButton(label = 'Print', size) {
  return h('button', { type: 'button', class: `btn btn-secondary${size === 'sm' ? ' btn-sm' : ''}`, onClick: () => window.print() }, icon('printer', { size: 18 }), label);
}

// Wraps a password input with a Show / Hide button (changes only the input type)
export function passwordToggle(input) {
  const btn = h('button', { type: 'button', class: 'icon-btn pw-toggle', 'aria-label': 'Show password', 'aria-pressed': 'false' }, icon('eye'));
  btn.addEventListener('click', () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.setAttribute('aria-pressed', String(show));
    btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    btn.replaceChildren(icon(show ? 'eyeOff' : 'eye'));
  });
  return h('div', { class: 'pw-wrap' }, input, btn);
}

// Round avatar with initials, coloured by role
const ROLE_TILE = { 'Administrator': 'navy', 'Property Owner': 'violet', 'Property Manager': 'teal', 'Tenant': 'blue',
  'Maintenance Staff': 'amber', 'Leasing Officer': 'rose', 'Accountant': 'green' };
export function avatar(name, role, size) {
  const initials = String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
  return h('span', { class: `avatar tile-${ROLE_TILE[role] || 'gray'}${size ? ' avatar-' + size : ''}`, 'aria-hidden': 'true' }, initials);
}
export function emptyState({ title, text, action, image = true }) {
  return h('div', { class: 'empty' },
    image ? h('img', { class: 'empty-img', src: 'assets/images/empty-state.webp', width: '480', height: '320', alt: '', loading: 'lazy', decoding: 'async' }) : null,
    h('h2', null, title), text && h('p', null, text), action || null);
}
// Whole-page error: not found, access denied or a failed load. The h1 gets focus like any page title.
const ERR_ICON = { notFound: 'search', denied: 'lock', failed: 'alert' };
export function errorCard({ kind = 'failed', title, text, retry, back }) {
  const id = nextId('err');
  return h('section', { class: `error-card error-${kind}`, 'aria-labelledby': id },
    h('span', { class: 'error-icon', 'aria-hidden': 'true' }, icon(ERR_ICON[kind] || 'alert', { size: 28 })),
    h('h1', { id, tabindex: '-1' }, title), text ? h('p', null, text) : null,
    h('div', { class: 'error-actions' },
      retry ? h('button', { type: 'button', class: 'btn btn-primary', onClick: retry }, icon('refresh', { size: 18 }), 'Try again') : null,
      back ? h('a', { class: 'btn btn-secondary', href: back.href }, icon('arrowLeft', { size: 18 }), back.label) : null,
      h('a', { class: `btn ${retry || back ? 'btn-secondary' : 'btn-primary'}`, href: '#/dashboard' }, 'Go to dashboard')));
}
export function alertBox(kind, ...content) {
  return h('div', { class: `alert alert-${kind}`, role: kind === 'danger' ? 'alert' : 'status' },
    icon(kind === 'danger' || kind === 'warn' ? 'alert' : kind === 'success' ? 'checkCircle' : 'info'), h('div', null, content));
}
export function section(title, ...kids) {
  const id = nextId('sec');
  return h('section', { class: 'section', 'aria-labelledby': id }, h('h2', { class: 'section-title', id }, title), kids);
}

export function timeline(items, emptyText) {
  if (!items.length) return h('p', { class: 'muted' }, emptyText);
  return h('ul', { class: 'timeline' }, items.map((i) => h('li', null,
    h('p', { class: 'timeline-meta' }, h('strong', null, i.author), ' · ', h('time', { datetime: i.time }, fmtDateTime(i.time))), h('p', null, i.body))));
}

export function textBlock(title, text) {
  if (text === null || text === undefined || text === '') return null;
  return h('div', { class: 'text-block mt-5' }, h('h2', { class: 'section-title' }, title), h('p', null, text));
}

export function historyList(items, { emptyText, tenantView = false, labels = {}, formatValue = (k, v) => shortValue(v) } = {}) {
  if (!items.length) return h('p', { class: 'muted' }, emptyText);
  return h('ul', { class: 'timeline' }, items.map((i) => h('li', null,
    h('p', { class: 'timeline-meta' }, h('strong', null, tenantView ? i.actor : (i.actor_name || 'System')), ' · ', h('time', { datetime: i.created_at }, fmtDateTime(i.created_at))),
    h('p', null, i.summary),
    !tenantView && i.reason ? h('p', { class: 'muted' }, `Reason: ${i.reason}`) : null,
    !tenantView && i.changes ? h('ul', { class: 'plain-list' }, Object.entries(i.changes).map(([k, ch]) => h('li', { class: 'muted' },
      `${labels[k] || k}: ${formatValue(k, ch.from)} → ${formatValue(k, ch.to)}`))) : null)));
}

// ---------- Haven calendar: a calendar button beside every date and month field ----------
const MONTH_NAMES = Array.from({ length: 12 }, (_, m) => new Date(2000, m, 1).toLocaleDateString('en-PH', { month: 'long' }));
const WEEK = Array.from({ length: 7 }, (_, d) => new Date(2023, 0, 1 + d));     // 1 Jan 2023 was a Sunday
const pad2 = (n) => String(n).padStart(2, '0');
const isoDay = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const isoMonth = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
const parseDay = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
const parseMonth = (v) => { const m = /^(\d{4})-(\d{2})$/.exec(v || ''); return m ? new Date(+m[1], +m[2] - 1, 1) : null; };
const longDay = (d) => d.toLocaleDateString('en-PH', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
// Same day in another month, kept inside that month (31 Jan + 1 month = 28 Feb)
const addMonths = (d, n) => { const t = new Date(d.getFullYear(), d.getMonth() + n, 1); return new Date(t.getFullYear(), t.getMonth(), Math.min(d.getDate(), new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate())); };

export function datePicker(input) {
  const monthMode = input.type === 'month';
  const key = monthMode ? isoMonth : isoDay, parse = monthMode ? parseMonth : parseDay;
  const id = nextId('cal');
  const btn = h('button', { type: 'button', class: 'icon-btn date-btn', popovertarget: id, 'aria-label': monthMode ? 'Choose month' : 'Choose date' }, icon('calendar', { size: 20 }));
  const panel = h('div', { class: 'cal-panel', id, popover: 'auto', role: 'dialog', 'aria-label': monthMode ? 'Choose a month' : 'Choose a date' });
  const wrap = h('div', { class: 'date-wrap' }, input, btn, panel);
  let focus = null;

  const inRange = (d) => { const k = key(d); return (!input.min || k >= input.min) && (!input.max || k <= input.max); };
  const clamp = (d) => { if (input.min && key(d) < input.min) return parse(input.min) || d; if (input.max && key(d) > input.max) return parse(input.max) || d; return d; };
  const label = () => (input.labels && input.labels[0] ? input.labels[0].textContent.replace(/\*|\(required\)/g, '').trim() : '');

  function choose(d) {
    if (d && !inRange(d)) return;
    input.value = d ? key(d) : '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    panel.hidePopover();
    btn.focus();
  }

  function yearOptions() {
    const now = new Date().getFullYear();
    const lo = Math.min(input.min ? +input.min.slice(0, 4) : now - 100, focus.getFullYear());
    const hi = Math.max(input.max ? +input.max.slice(0, 4) : now + 10, focus.getFullYear());
    const out = [];
    for (let y = hi; y >= lo; y--) out.push(h('option', { value: y }, String(y)));
    return out;
  }

  // keep: a selector to refocus after the panel is rebuilt (the month and year controls)
  function render(moveFocus, keep) {
    const today = new Date(), selected = parse(input.value);
    const navBtn = (lbl, ic, delta) => h('button', { type: 'button', class: 'icon-btn cal-nav', 'aria-label': lbl, onClick: () => { focus = monthMode ? new Date(focus.getFullYear() + delta, focus.getMonth(), 1) : addMonths(focus, delta); render(false, `[aria-label="${lbl}"]`); } }, icon(ic, { size: 18 }));
    const yearSel = h('select', { class: 'cal-select', 'aria-label': 'Year', value: String(focus.getFullYear()),
      onChange: (e) => { focus = monthMode ? new Date(+e.target.value, focus.getMonth(), 1) : addMonths(focus, (+e.target.value - focus.getFullYear()) * 12); render(false, 'select[aria-label="Year"]'); } }, yearOptions());
    const head = monthMode
      ? h('div', { class: 'cal-head' }, navBtn('Previous year', 'chevronL', -1), yearSel, navBtn('Next year', 'chevronR', 1))
      : h('div', { class: 'cal-head' }, navBtn('Previous month', 'chevronL', -1),
          h('select', { class: 'cal-select', 'aria-label': 'Month', value: String(focus.getMonth()),
            onChange: (e) => { focus = addMonths(focus, +e.target.value - focus.getMonth()); render(false, 'select[aria-label="Month"]'); } }, MONTH_NAMES.map((m, i) => h('option', { value: i }, m))),
          yearSel, navBtn('Next month', 'chevronR', 1));

    let body;
    if (monthMode) {
      body = h('div', { class: 'cal-months', role: 'group', 'aria-label': `Months of ${focus.getFullYear()}` }, MONTH_NAMES.map((m, i) => {
        const d = new Date(focus.getFullYear(), i, 1), ok = inRange(d);
        const isSel = selected && key(selected) === key(d), isNow = key(today) === key(d);
        return h('button', { type: 'button', class: 'cal-cell cal-month', 'data-key': key(d), tabindex: i === focus.getMonth() ? '0' : '-1',
          'aria-pressed': isSel ? 'true' : 'false', 'aria-current': isNow ? 'date' : null, 'aria-disabled': ok ? null : 'true',
          'aria-label': `${m} ${focus.getFullYear()}${isNow ? ', this month' : ''}${ok ? '' : ', not available'}`, onClick: () => choose(d) }, m.slice(0, 3));
      }));
    } else {
      const first = new Date(focus.getFullYear(), focus.getMonth(), 1);
      const start = addDays(first, -first.getDay());
      const days = new Date(focus.getFullYear(), focus.getMonth() + 1, 0).getDate();
      const weeks = Math.ceil((first.getDay() + days) / 7);
      body = h('table', { class: 'cal-grid', role: 'grid', 'aria-label': `${MONTH_NAMES[focus.getMonth()]} ${focus.getFullYear()}` },
        h('thead', null, h('tr', null, WEEK.map((w) => h('th', { scope: 'col', abbr: w.toLocaleDateString('en-PH', { weekday: 'long' }) }, w.toLocaleDateString('en-PH', { weekday: 'short' }).slice(0, 2))))),
        h('tbody', null, Array.from({ length: weeks }, (_, wk) => h('tr', null, Array.from({ length: 7 }, (_, wd) => {
          const d = addDays(start, wk * 7 + wd);
          if (d.getMonth() !== focus.getMonth()) return h('td', { role: 'gridcell' });
          const ok = inRange(d), isSel = selected && key(selected) === key(d), isNow = key(today) === key(d);
          return h('td', { role: 'gridcell', 'aria-selected': isSel ? 'true' : 'false' },
            h('button', { type: 'button', class: 'cal-cell cal-day', 'data-key': key(d), tabindex: d.getDate() === focus.getDate() ? '0' : '-1',
              'aria-current': isNow ? 'date' : null, 'aria-disabled': ok ? null : 'true',
              'aria-label': `${longDay(d)}${isNow ? ', today' : ''}${isSel ? ', selected' : ''}${ok ? '' : ', not available'}`, onClick: () => choose(d) }, String(d.getDate())));
        })))));
    }
    const nowD = monthMode ? new Date(today.getFullYear(), today.getMonth(), 1) : today;
    const foot = h('div', { class: 'cal-foot' },
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm', disabled: !inRange(nowD), onClick: () => choose(nowD) }, monthMode ? 'This month' : 'Today'),
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onClick: () => choose(null) }, 'Clear'));
    panel.replaceChildren(h('p', { class: 'cal-title' }, label() ? `${monthMode ? 'Month' : 'Date'}: ${label()}` : (monthMode ? 'Choose a month' : 'Choose a date')), head, body, foot);
    const target = moveFocus ? panel.querySelector(`[data-key="${key(focus)}"]`) : keep ? panel.querySelector(keep) : null;
    if (target) target.focus({ preventScroll: true });
  }

  // Arrow keys move by day (or month), Page Up / Page Down by month (or year), Home / End to the week's (row's) ends
  panel.addEventListener('keydown', (e) => {
    if (!e.target.classList.contains('cal-cell')) return;
    let next = null;
    if (monthMode) {
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3, PageUp: -12, PageDown: 12 }[e.key];
      if (step !== undefined) next = new Date(focus.getFullYear(), focus.getMonth() + step, 1);
      if (e.key === 'Home') next = new Date(focus.getFullYear(), focus.getMonth() - (focus.getMonth() % 3), 1);
      if (e.key === 'End') next = new Date(focus.getFullYear(), focus.getMonth() - (focus.getMonth() % 3) + 2, 1);
    } else {
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
      if (step !== undefined) next = addDays(focus, step);
      if (e.key === 'PageUp') next = addMonths(focus, e.shiftKey ? -12 : -1);
      if (e.key === 'PageDown') next = addMonths(focus, e.shiftKey ? 12 : 1);
      if (e.key === 'Home') next = addDays(focus, -focus.getDay());
      if (e.key === 'End') next = addDays(focus, 6 - focus.getDay());
    }
    if (!next) return;
    e.preventDefault();
    focus = next;
    render(true);
  });

  panel.addEventListener('toggle', (e) => {
    if (e.newState !== 'open') {
      btn.setAttribute('aria-expanded', 'false');
      if (!panel.contains(document.activeElement) && document.activeElement !== document.body) return;
      btn.focus();
      return;
    }
    btn.setAttribute('aria-expanded', 'true');
    const today = new Date();
    focus = clamp(parse(input.value) || (monthMode ? new Date(today.getFullYear(), today.getMonth(), 1) : today));
    render(false);
    const r = wrap.getBoundingClientRect(), w = panel.offsetWidth, ph = panel.offsetHeight;
    const top = r.bottom + 4 + ph > window.innerHeight ? Math.max(8, r.top - 4 - ph) : r.bottom + 4;
    panel.style.top = `${top}px`;
    panel.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
    render(true);
  });
  return wrap;
}

const STAY_KEY = 'haven.stayOnFilter';
export function filterBar({ label, path, query, fields, keep = {}, stayOnApply = false }) {
  const onlySearch = fields.every((f) => f.kind === 'search');
  const controls = fields.map((f) => {
    const id = nextId('f');
    if (f.kind === 'check') {
      return h('div', { class: 'check' }, h('input', { id, name: f.name, type: 'checkbox', checked: query[f.name] === 'true' }), h('label', { for: id }, f.label));
    }
    if (f.kind === 'select') {
      return h('div', { class: 'field' }, h('label', { for: id }, f.label),
        h('select', { id, name: f.name, value: query[f.name] || '' }, h('option', { value: '' }, f.allLabel),
          f.options.map((o) => (typeof o === 'string' ? h('option', { value: o }, o) : h('option', { value: o.value }, o.label)))));
    }
    if (f.kind === 'date') {
      return h('div', { class: 'field' }, h('label', { for: id }, f.label), datePicker(h('input', { id, name: f.name, type: 'date', value: query[f.name] || '' })));
    }
    return h('div', { class: 'field' }, h('label', { for: id }, f.label),
      h('input', { id, name: f.name, type: 'search', value: query[f.name] || '', placeholder: f.placeholder, maxlength: 100 }));
  });
  const form = h('form', { class: 'filters', role: 'search', 'aria-label': label }, controls,
    h('div', { class: 'filters-actions' },
      h('button', { type: 'submit', class: 'btn btn-primary' }, icon('search', { size: 18 }), onlySearch ? 'Search' : 'Apply'),
      h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => { remember(); go(path + qs(keep)); } }, 'Reset')));
  function remember() { if (stayOnApply) tabStore.set(STAY_KEY, path + '|' + label); }
  if (stayOnApply && tabStore.get(STAY_KEY) === path + '|' + label) {
    try { sessionStorage.removeItem(STAY_KEY); } catch { /* storage unavailable */ }
    // Runs after the app has shown the page, scrolled to the top and focused the title.
    setTimeout(() => {
      if (!form.isConnected) return;
      form.scrollIntoView({ block: 'start' });
      const first = form.querySelector('input, select');
      if (first) first.focus({ preventScroll: true });
    }, 0);
  }
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    remember();
    const values = { ...keep };
    for (const f of fields) {
      const el = form.elements[f.name];
      values[f.name] = f.kind === 'check' ? (el.checked ? 'true' : '') : el.value.trim();
    }
    go(path + qs(values));
  });
  return form;
}

export function tabNav({ label, items }) {
  return h('nav', { class: 'tabs', 'aria-label': label },
    items.map((t) => h('a', { href: t.href, 'aria-current': t.current ? 'page' : null }, t.label)));
}

// True when any of the named filters is set in the page address.
export const isFiltered = (query, names) => names.some((n) => query[n] !== undefined && query[n] !== '');

export function resultsCount({ total, page, limit, filtered, noun }) {
  if (!total) return null;
  const [one, many] = noun;
  const from = (page - 1) * limit + 1, to = Math.min(total, page * limit);
  const word = total === 1 ? one : many, match = filtered ? 'matching ' : '';
  const text = total > limit && from <= total ? `Showing ${from}–${to} of ${total} ${match}${many}` : `${total} ${match}${word}`;
  return h('p', { class: 'results-count' }, text);
}

export function listEmpty({ filtered, total = 0, path, query = {}, keep = {}, noun, title, text, action, stayLabel }) {
  if ((parseInt(query.page, 10) || 1) > 1) {
    return emptyState({ title: 'Nothing on this page',
      text: total > 0 ? `This page is past the end of the list. There are ${total} ${total === 1 ? noun[0] : noun[1]} in all.` : 'This page is past the end of the list.',
      action: h('a', { class: 'btn btn-secondary', href: '#' + path + qs({ ...query, page: '' }) }, 'Go to the first page') });
  }
  if (filtered) {
    return emptyState({ title: `No ${noun[1]} match these filters`, text: 'Try different filters, or reset them to see everything.',
      action: h('a', { class: 'btn btn-secondary', href: '#' + path + qs(keep), onClick: stayLabel ? () => tabStore.set(STAY_KEY, path + '|' + stayLabel) : null }, 'Reset filters') });
  }
  return emptyState({ title, text, action });
}

// "More actions" button: the extra row actions in a popover (Esc and clicking outside close it).
export function moreMenu(items, label = 'More actions') {
  const id = nextId('more');
  const panel = h('div', { class: 'more-panel', id, popover: 'auto' }, items);
  const trigger = h('button', { type: 'button', class: 'icon-btn icon-btn-bordered', popovertarget: id, 'aria-label': label, title: label }, icon('moreH'));
  panel.addEventListener('toggle', (e) => {
    if (e.newState !== 'open') return;
    const r = trigger.getBoundingClientRect(), w = panel.offsetWidth, ph = panel.offsetHeight;
    const top = r.bottom + 4 + ph > window.innerHeight ? Math.max(8, r.top - 4 - ph) : r.bottom + 4;
    panel.style.top = `${top}px`;
    panel.style.left = `${Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8))}px`;
    const first = panel.querySelector('button, a'); if (first) first.focus({ preventScroll: true });
  });
  // Close first and return focus to the trigger, so a dialog opened by the item returns focus there.
  panel.addEventListener('click', (e) => { if (e.target.closest('button, a')) { panel.hidePopover(); trigger.focus(); } }, true);
  return h('span', { class: 'more-wrap' }, trigger, panel);
}
// The menu is placed once when it opens, so scrolling closes it.
window.addEventListener('scroll', (e) => document.querySelectorAll('.more-panel:popover-open, .cal-panel:popover-open').forEach((p) => { if (!p.contains(e.target)) p.hidePopover(); }), { passive: true, capture: true });
// Row actions: at most two visible, the rest go into the More actions menu.
function collapseActions(v) {
  if (!v || !v.nodeType) return v;
  const btns = [...v.children].filter((c) => c.matches('.btn, a, button'));
  if (btns.length <= 2) return v;
  const extra = btns.slice(2);
  extra.forEach((b) => b.remove());
  v.append(moreMenu(extra));
  return v;
}

export function dataTable({ caption, columns, rows }) {
  const head = h('tr', null, columns.map((c) => h('th', { scope: 'col', class: c.align === 'end' ? 'end' : null }, c.label)));
  const body = rows.map((row) => h('tr', null, columns.map((c) => {
    const v = c.actions ? collapseActions(c.render ? c.render(row) : row[c.key]) : c.render ? c.render(row) : row[c.key];
    const cls = [c.align === 'end' ? 'end' : '', c.actions ? 'actions-cell' : ''].filter(Boolean).join(' ');
    return h('td', { 'data-label': c.label, class: cls || null }, v === null || v === undefined || v === '' ? '—' : v);
  })));
  return h('div', { class: 'table-wrap', role: 'region', 'aria-label': caption, tabindex: '0' },
    h('table', { class: 'data' }, h('caption', { class: 'sr-only' }, caption), h('thead', null, head), h('tbody', null, body)));
}
export function pager({ page, limit, total, onPage }) {
  if (total <= limit) return null;
  const pages = Math.ceil(total / limit);
  return h('nav', { class: 'pager', 'aria-label': 'Pagination' },
    h('p', { class: 'muted' }, `Page ${page} of ${pages} (${total} results)`),
    h('div', { class: 'pager-btns' },
      h('button', { type: 'button', class: 'btn btn-secondary btn-sm', disabled: page <= 1, onClick: () => onPage(page - 1) }, icon('chevronL', { size: 16 }), 'Previous'),
      h('button', { type: 'button', class: 'btn btn-secondary btn-sm', disabled: page >= pages, onClick: () => onPage(page + 1) }, 'Next', icon('chevronR', { size: 16 }))));
}

export function toast(message, kind = 'success') {
  const box = document.getElementById('toasts');
  const ic = { error: 'alert', warn: 'alert', info: 'info' }[kind] || 'checkCircle';
  const t = h('div', { class: `toast toast-${kind}`, role: kind === 'error' ? 'alert' : 'status' },
    h('span', { class: 'toast-icon', 'aria-hidden': 'true' }, icon(ic, { size: 18 })), h('span', { class: 'toast-text' }, message),
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Dismiss notification', onClick: () => t.remove() }, icon('x', { size: 16 })));
  box.append(t);
  setTimeout(() => t.remove(), kind === 'error' ? 9000 : 5000);
}

export async function runAction(fn, success, after) {
  try { await fn(); } catch (e) { toast(e && e.message ? e.message : 'Something went wrong. Please try again.', 'error'); return false; }
  if (success) toast(success);
  if (after) after();
  return true;
}

export function actionButton({ label, icon: iconName, kind = 'secondary', size, ariaLabel, onClick }) {
  const cls = ['btn', `btn-${kind}`, size === 'sm' ? 'btn-sm' : ''].filter(Boolean).join(' ');
  const btn = h('button', { type: 'button', class: cls, 'aria-label': ariaLabel }, iconName ? icon(iconName, { size: 18 }) : null, label);
  let busy = false;
  btn.addEventListener('click', async () => {
    if (busy) return;
    busy = true; btn.setAttribute('aria-disabled', 'true'); btn.setAttribute('aria-busy', 'true');
    try { await onClick(); } finally { busy = false; btn.removeAttribute('aria-disabled'); btn.removeAttribute('aria-busy'); }
  });
  return btn;
}

export function announce(text) {
  const a = document.getElementById('announcer');
  if (a) { a.textContent = ''; setTimeout(() => { a.textContent = text; }, 50); }
}

export function openDialog({ title, content, actions, onClose, wide = false }) {
  const previous = document.activeElement;
  const titleId = nextId('dlg-title');
  const dlg = h('dialog', { class: wide ? 'dialog dialog-wide' : 'dialog', 'aria-labelledby': titleId },
    h('div', { class: 'dialog-inner' },
      h('div', { class: 'dialog-head' }, h('h2', { id: titleId }, title),
        h('button', { type: 'button', class: 'icon-btn dialog-close', 'aria-label': 'Close dialog', onClick: () => dlg.close() }, icon('x'))),
      content,
      actions && actions.length ? h('div', { class: 'dialog-actions' }, actions) : null));

  dlg.addEventListener('close', () => {
    dlg.remove();
    if (previous && previous.isConnected && previous.focus) previous.focus();
    if (onClose) onClose();
  });
  document.body.append(dlg);
  dlg.showModal();
  const first = dlg.querySelector('.dialog-inner input:not([type=hidden]), .dialog-inner select, .dialog-inner textarea, .dialog-actions button');
  (first || dlg.querySelector('.dialog-close')).focus();
  return dlg;
}

export const closeDialog = (e) => e.currentTarget.closest('dialog').close();
const dismissLabel = (actionLabel) => (/^Cancel\b/.test(String(actionLabel)) ? 'Go back' : 'Cancel');

// Destructive confirms show a red warning icon beside the message
const dangerNote = (danger, message) => (danger
  ? h('div', { class: 'confirm-body' }, h('span', { class: 'confirm-icon', 'aria-hidden': 'true' }, icon('alert', { size: 22 })), h('p', null, message))
  : h('p', null, message));

export function confirmDialog({ title, message, confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    const cancel = h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => dlg.close() }, dismissLabel(confirmLabel));
    const ok = h('button', { type: 'button', class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, onClick: () => { result = true; dlg.close(); } }, confirmLabel);
    const dlg = openDialog({ title, content: dangerNote(danger, message), actions: [cancel, ok], onClose: () => resolve(result) });
  });
}

export function passwordSentDialog({ title, email, note, onClose }) {
  const done = h('button', { type: 'button', class: 'btn btn-primary', onClick: closeDialog }, 'Done');
  return openDialog({ title, actions: [done], onClose, content: h('div', null,
    alertBox('success', `A temporary password was sent to ${email}.`),
    h('p', { class: 'mt-4' }, note || 'They must choose a new password and set up the authenticator app when they first sign in.')) });
}

function fieldProblem(f, input) {
  if (f.type === 'file') return f.required && !input.files.length ? `${f.label} is required.` : null;
  if (f.type === 'number' && input.validity && input.validity.badInput) return `${f.label} must be a number.`;
  const v = input.value.trim();
  if (!v) return f.required ? `${f.label} is required.` : null;
  if (f.minlength && v.length < f.minlength) return `${f.label} must be at least ${f.minlength} characters.`;
  if (f.type === 'number') {
    const n = Number(v), lo = f.min ?? null, hi = f.max ?? null;
    if (Number.isNaN(n)) return `${f.label} must be a number.`;
    if ((lo !== null && n < Number(lo)) || (hi !== null && n > Number(hi))) {
      return lo !== null && hi !== null ? `${f.label} must be between ${lo} and ${hi}.` : lo !== null ? `${f.label} must be at least ${lo}.` : `${f.label} must be at most ${hi}.`;
    }
  }
  return null;
}

export function buildForm(fields, initial = {}) {
  const formId = nextId('form');
  const errBox = h('div', { class: 'alert alert-danger', role: 'alert', tabindex: '-1', hidden: true });
  const inputs = {}, errEls = {};
  const wrappers = fields.map((f) => {
    const id = `${formId}-${f.name}`, hintId = f.hint ? `${id}-hint` : null, errId = `${id}-err`;
    const common = { id, name: f.name, required: !!f.required, 'aria-describedby': [hintId, errId].filter(Boolean).join(' ') };
    let input;
    if (f.type === 'select') {
      input = h('select', common, f.placeholder !== undefined ? h('option', { value: '' }, f.placeholder) : null,
        (f.options || []).map((o) => h('option', { value: o.value }, o.label)));
    } else if (f.type === 'textarea') {
      input = h('textarea', { ...common, rows: f.rows || 4, maxlength: f.maxlength, minlength: f.minlength });
    } else if (f.type === 'file') {
      input = h('input', { ...common, type: 'file', accept: f.accept });
    } else {
      input = h('input', { ...common, type: f.type || 'text', autocomplete: f.autocomplete || 'off', min: f.min, max: f.max, step: f.step, maxlength: f.maxlength, minlength: f.minlength });
    }
    if (f.type !== 'file' && initial[f.name] !== undefined && initial[f.name] !== null) input.value = initial[f.name];
    // Optional: react to a change (for example, refill another select)
    if (f.onChange) input.addEventListener('change', () => f.onChange(input.value, inputs));
    inputs[f.name] = input;
    errEls[f.name] = h('p', { class: 'field-error', id: errId, hidden: true });
    return h('div', { class: 'field' },
      h('label', { for: id }, f.label, f.required ? h('span', { class: 'req', 'aria-hidden': 'true' }, '*') : null,
        f.required ? h('span', { class: 'sr-only' }, ' (required)') : null),
      hintId ? h('p', { class: 'field-hint', id: hintId }, f.hint) : null, f.type === 'date' || f.type === 'month' ? datePicker(input) : input, errEls[f.name]);
  });
  const el = h('form', { novalidate: true }, errBox, wrappers);

  const clear = () => {
    errBox.hidden = true; errBox.replaceChildren();
    for (const f of fields) { inputs[f.name].removeAttribute('aria-invalid'); errEls[f.name].hidden = true; errEls[f.name].textContent = ''; }
  };
  const showErrors = (messages) => {
    errBox.replaceChildren(icon('alert'), h('div', null, h('strong', null, messages.length > 1 ? 'Please fix the following:' : 'Please fix this:'),
      h('ul', null, messages.map((m) => h('li', null, m)))));
    errBox.hidden = false; errBox.focus();
  };
  return {
    el,
    values() { return Object.fromEntries(fields.map((f) => [f.name, f.type === 'file' ? (inputs[f.name].files[0] || null) : inputs[f.name].value.trim()])); },
    showErrors,
    // Client-side required check; returns true when OK
    validate() {
      clear();
      const problems = [];
      for (const f of fields) {
        const msg = fieldProblem(f, inputs[f.name]);
        if (msg) {
          problems.push(msg);
          inputs[f.name].setAttribute('aria-invalid', 'true');
          errEls[f.name].replaceChildren(icon('alert', { size: 16 }), h('span', null, msg)); errEls[f.name].hidden = false;
        }
      }
      if (problems.length) { showErrors(problems); inputs[fields.find((f) => inputs[f.name].getAttribute('aria-invalid')).name].focus(); }
      return problems.length === 0;
    },
    clear,
  };
}

// CHANGED in C1 (line 1 of 2): new optional "extra" option
export function formDialog({ title, intro, extra, fields, initial, submitLabel = 'Save', danger = false, onSubmit }) {
  const form = buildForm(fields, initial);
  const submit = h('button', { type: 'submit', class: `btn ${danger ? 'btn-danger' : 'btn-primary'}` }, submitLabel);
  const cancel = h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => dlg.close() }, dismissLabel(submitLabel));
  form.el.append(h('div', { class: 'dialog-actions' }, cancel, submit));
  form.el.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!form.validate()) return;
    submit.disabled = true; submit.setAttribute('aria-busy', 'true');
    try { await onSubmit(form.values()); dlg.close(); }
    catch (err) {
      form.showErrors(err instanceof ApiError ? (err.details && err.details.length ? err.details : [err.message]) : ['Something went wrong. Please try again.']);
    } finally { submit.disabled = false; submit.removeAttribute('aria-busy'); }
  });
  // CHANGED in C1 (line 2 of 2): "extra" is shown between the intro and the form
  const lead = intro ? (danger ? h('div', { class: 'mb-4' }, dangerNote(true, intro)) : h('p', { class: 'muted mb-4' }, intro)) : null;
  const dlg = openDialog({ title, content: [lead, extra || null, form.el] });
  return dlg;
}
