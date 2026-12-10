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
  success: ['Paid', 'Active', 'Approved', 'Completed', 'Resolved', 'Occupied', 'Available'],
  warn: ['Pending', 'Pending Approval', 'Under Review', 'Assigned', 'Reserved', 'Scheduled', 'Partially Paid', 'Unpaid', 'Unread'],
  danger: ['Overdue', 'Rejected', 'Terminated', 'Urgent', 'Failed', 'Denied', 'FAILURE', 'DENIED', 'Locked'],
  info: ['In Progress', 'Open', 'Vacant', 'High'],
};
const TONE_ICON = { success: 'checkCircle', warn: 'clock', danger: 'alert', info: 'info', neutral: 'minus' };
export function statusBadge(status) {
  const tone = Object.keys(TONES).find((t) => TONES[t].includes(status)) || 'neutral';
  return h('span', { class: `badge badge-${tone}` }, icon(TONE_ICON[tone], { size: 14 }), status);
}

// ---------------- shared navigation ----------------
// A list page remembers its own URL (filters, search, page) for this browser tab. The Back button and the first
// breadcrumb of the matching detail page return there. Saved values are only used when they point to that same
// list, and they are cleared when the user signs in, signs out or the session expires (see app.js).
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
// The standard Back button: always the first header action. On narrow screens it gets its own row (CSS .page-back).
export function backButton(href, label) {
  return h('div', { class: 'page-back' }, h('a', { class: 'btn btn-secondary', href }, icon('chevronL', { size: 16 }), label));
}

// status (optional): a badge, or a list of badges, shown beside the title on detail pages.
export function pageHeader({ title, description, actions, breadcrumbs, back, status }) {
  const all = [back ? backButton(back.href, back.label) : null, ...(actions || [])].filter(Boolean);
  return h('header', { class: 'page-header' },
    h('div', null,
      breadcrumbs && h('nav', { class: 'breadcrumb', 'aria-label': 'Breadcrumb' },
        h('ol', null, breadcrumbs.map((b, i) => {
          const last = i === breadcrumbs.length - 1;
          return h('li', last ? { 'aria-current': 'page', title: String(b.label) } : null, b.href ? h('a', { href: b.href }, b.label) : b.label);
        }))),
      status
        ? h('div', { class: 'page-title' }, h('h1', { tabindex: '-1' }, title),
            h('span', { class: 'page-status' }, h('span', { class: 'sr-only' }, 'Status: '), status))
        : h('h1', { tabindex: '-1' }, title),
      description && h('p', null, description)),
    all.length ? h('div', { class: 'page-actions' }, all) : null);
}
export const loading = (text = 'Loading…') =>
  h('div', { class: 'loading', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', null, text));
export function emptyState({ title, text, action }) {
  return h('div', { class: 'empty' }, h('h2', null, title), text && h('p', null, text), action || null);
}
export function errorState(err, retry) {
  return h('div', { class: 'alert alert-danger', role: 'alert' }, icon('alert'),
    h('div', null, h('strong', null, 'We could not load this page. '), err && err.message ? err.message : '',
      retry ? h('div', { class: 'mt-2' }, h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onClick: retry }, icon('refresh', { size: 16 }), 'Try again')) : null));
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

// ---------- detail pages (P4) ----------
// A titled block of text typed by a person (description, findings, reasons). Line breaks are kept.
// Returns nothing when there is no text, so callers can list optional blocks without their own checks.
export function textBlock(title, text) {
  if (text === null || text === undefined || text === '') return null;
  return h('div', { class: 'text-block mt-5' }, h('h2', { class: 'section-title' }, title), h('p', null, text));
}

// Activity history from record_history, one version for every module.
// The server already removes entries and fields a tenant may not see. With tenantView the screen also shows only
// the tenant-safe actor label and the summary: never the staff name, the reason, or old and new values.
//   emptyText    shown when there are no entries
//   labels       field name -> label for the old/new lines (staff view only)
//   formatValue  (field, value) -> text; defaults to shortValue
export function historyList(items, { emptyText, tenantView = false, labels = {}, formatValue = (k, v) => shortValue(v) } = {}) {
  if (!items.length) return h('p', { class: 'muted' }, emptyText);
  return h('ul', { class: 'timeline' }, items.map((i) => h('li', null,
    h('p', { class: 'timeline-meta' }, h('strong', null, tenantView ? i.actor : (i.actor_name || 'System')), ' · ', h('time', { datetime: i.created_at }, fmtDateTime(i.created_at))),
    h('p', null, i.summary),
    !tenantView && i.reason ? h('p', { class: 'muted' }, `Reason: ${i.reason}`) : null,
    !tenantView && i.changes ? h('ul', { class: 'plain-list' }, Object.entries(i.changes).map(([k, ch]) => h('li', { class: 'muted' },
      `${labels[k] || k}: ${formatValue(k, ch.from)} → ${formatValue(k, ch.to)}`))) : null)));
}

// ---------- list pages (P4) ----------
// The standard filter bar. Apply puts the values in the page address, so Back, reload and the remembered list keep
// them; Reset opens the plain list. The submit button says "Search" when the bar has only a search box.
//   fields: { name, label, kind: 'search' | 'select' | 'check' | 'date', placeholder, options (strings or {value,label}), allLabel }
//   keep:   address values that are not filters but must stay on Apply and Reset (for example the billing tab)
//   stayOnApply: for a filter far down a page (Property access). After Apply or Reset the page normally opens at the
//          top; with this option it scrolls back to the filter and puts the keyboard focus on its first control.
//          Only after Apply / Reset in this tab: opening the page normally still starts at the top.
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
      return h('div', { class: 'field' }, h('label', { for: id }, f.label), h('input', { id, name: f.name, type: 'date', value: query[f.name] || '' }));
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
// Links that switch between views of one page (billing sections, all / unread notices). The current one is marked
// with aria-current, so screen readers say which view is open. items: { href, label, current }
export function tabNav({ label, items }) {
  return h('nav', { class: 'tabs', 'aria-label': label },
    items.map((t) => h('a', { href: t.href, 'aria-current': t.current ? 'page' : null }, t.label)));
}

// True when any of the named filters is set in the page address.
export const isFiltered = (query, names) => names.some((n) => query[n] !== undefined && query[n] !== '');

// The line above a list: how many records there are, which ones this page shows, and whether filters are on.
//   noun: [singular, plural], for example ['complaint', 'complaints']
export function resultsCount({ total, page, limit, filtered, noun }) {
  if (!total) return null;
  const [one, many] = noun;
  const from = (page - 1) * limit + 1, to = Math.min(total, page * limit);
  const word = total === 1 ? one : many, match = filtered ? 'matching ' : '';
  const text = total > limit && from <= total ? `Showing ${from}–${to} of ${total} ${match}${many}` : `${total} ${match}${word}`;
  return h('p', { class: 'results-count' }, text);
}

// The empty state of a list, in one of three forms:
//   filters are on   -> "No ... match these filters" with a Reset filters link
//   page past the end -> a link back to the first page (the address names page 2 or later and it has no rows)
//   nothing yet      -> the page's own title, text and action
// The list APIs count the total from the rows they return, so a page past the end comes back with total 0.
// That is why the page number in the address decides, not the total.
//   stayLabel: the label of a filterBar with stayOnApply, so "Reset filters" also returns to that filter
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

export function dataTable({ caption, columns, rows }) {
  const head = h('tr', null, columns.map((c) => h('th', { scope: 'col', class: c.align === 'end' ? 'end' : null }, c.label)));
  const body = rows.map((row) => h('tr', null, columns.map((c) => {
    const v = c.render ? c.render(row) : row[c.key];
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
  const t = h('div', { class: `toast toast-${kind}`, role: kind === 'error' ? 'alert' : 'status' },
    icon(kind === 'error' ? 'alert' : 'checkCircle'), h('span', null, message),
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Dismiss notification', onClick: () => t.remove() }, icon('x', { size: 16 })));
  box.append(t);
  setTimeout(() => t.remove(), kind === 'error' ? 9000 : 5000);
}
// Runs a request started from a page button. On success: the message, then "after" (usually ctx.reload).
// On failure: the error as a toast. Returns true when the request worked.
export async function runAction(fn, success, after) {
  try { await fn(); } catch (e) { toast(e && e.message ? e.message : 'Something went wrong. Please try again.', 'error'); return false; }
  if (success) toast(success);
  if (after) after();
  return true;
}

// A page button whose click runs async work (loading a picklist, a confirmation, a request).
// While the work runs the button is marked busy and further clicks are ignored, so nothing is sent twice.
// aria-disabled is used instead of disabled so keyboard focus stays on the button and can return to it.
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
  // CHANGED in Phase 2 improvements: clicking the dark area outside a dialog no longer closes it.
  // A dialog now closes only through its Cancel / Close / action buttons (the Esc key still closes it).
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

// Click handler for a dialog button that just closes its dialog ("Close", "Done").
export const closeDialog = (e) => e.currentTarget.closest('dialog').close();
// The button that closes a dialog without doing anything says "Cancel". When the action itself is a cancellation
// ("Cancel request"), it says "Go back" instead, so the two buttons are never "Cancel" and "Cancel request".
const dismissLabel = (actionLabel) => (/^Cancel\b/.test(String(actionLabel)) ? 'Go back' : 'Cancel');

export function confirmDialog({ title, message, confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    const cancel = h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => dlg.close() }, dismissLabel(confirmLabel));
    const ok = h('button', { type: 'button', class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, onClick: () => { result = true; dlg.close(); } }, confirmLabel);
    const dlg = openDialog({ title, content: h('p', null, message), actions: [cancel, ok], onClose: () => resolve(result) });
  });
}

// Shows a new temporary password once (new account, password reset, approved registration).
//   message: who to give it to;  lostText: what to do if it is lost
export function tempPasswordDialog({ title, message, password, lostText, onClose }) {
  const copy = h('button', { type: 'button', class: 'btn btn-secondary', onClick: async () => {
    try { await navigator.clipboard.writeText(password); toast('Password copied.'); } catch { toast('Could not copy automatically. Select the password and copy it.', 'error'); }
  } }, 'Copy password');
  const done = h('button', { type: 'button', class: 'btn btn-primary', onClick: closeDialog }, 'Done');
  return openDialog({ title, actions: [copy, done], onClose, content: h('div', null,
    h('p', null, message),
    h('code', { class: 'secret', 'aria-label': 'Temporary password' }, password),
    alertBox('warn', h('strong', null, 'This is the only time it is shown. '), `It is not stored anywhere you can read it again. ${lostText}`)) });
}

// ---------- forms ----------
// The first problem with one field, or null. Checks only what the server also checks: required fields,
// a minimum length (field option minlength) and number ranges (min / max). The server always checks again.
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
    inputs[f.name] = input;
    errEls[f.name] = h('p', { class: 'field-error', id: errId, hidden: true });
    return h('div', { class: 'field' },
      h('label', { for: id }, f.label, f.required ? h('span', { class: 'req', 'aria-hidden': 'true' }, '*') : null,
        f.required ? h('span', { class: 'sr-only' }, ' (required)') : null),
      hintId ? h('p', { class: 'field-hint', id: hintId }, f.hint) : null, input, errEls[f.name]);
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
          errEls[f.name].textContent = msg; errEls[f.name].hidden = false;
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
  const dlg = openDialog({ title, content: [intro ? h('p', { class: 'muted mb-4' }, intro) : null, extra || null, form.el] });
  return dlg;
}
