import { icon } from './icons.js';
import { ApiError } from './api.js';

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

export function pageHeader({ title, description, actions, breadcrumbs, back }) {
  const all = [back ? backButton(back.href, back.label) : null, ...(actions || [])].filter(Boolean);
  return h('header', { class: 'page-header' },
    h('div', null,
      breadcrumbs && h('nav', { class: 'breadcrumb', 'aria-label': 'Breadcrumb' },
        h('ol', null, breadcrumbs.map((b, i) => {
          const last = i === breadcrumbs.length - 1;
          return h('li', last ? { 'aria-current': 'page', title: String(b.label) } : null, b.href ? h('a', { href: b.href }, b.label) : b.label);
        }))),
      h('h1', { tabindex: '-1' }, title),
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
      retry ? h('div', { style: 'margin-top:.6rem' }, h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onClick: retry }, icon('refresh', { size: 16 }), 'Try again')) : null));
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

export function confirmDialog({ title, message, confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    const cancel = h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => dlg.close() }, 'Cancel');
    const ok = h('button', { type: 'button', class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, onClick: () => { result = true; dlg.close(); } }, confirmLabel);
    const dlg = openDialog({ title, content: h('p', null, message), actions: [cancel, ok], onClose: () => resolve(result) });
  });
}

// ---------- forms ----------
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
      input = h('textarea', { ...common, rows: f.rows || 4, maxlength: f.maxlength });
    } else if (f.type === 'file') {
      input = h('input', { ...common, type: 'file', accept: f.accept });
    } else {
      input = h('input', { ...common, type: f.type || 'text', autocomplete: f.autocomplete || 'off', min: f.min, max: f.max, step: f.step, maxlength: f.maxlength });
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
        if (f.required && (f.type === 'file' ? !inputs[f.name].files.length : !inputs[f.name].value.trim())) {
          problems.push(`${f.label} is required.`);
          inputs[f.name].setAttribute('aria-invalid', 'true');
          errEls[f.name].textContent = `${f.label} is required.`; errEls[f.name].hidden = false;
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
  const cancel = h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => dlg.close() }, 'Cancel');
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
  const dlg = openDialog({ title, content: [intro ? h('p', { class: 'muted', style: 'margin-bottom:1rem' }, intro) : null, extra || null, form.el] });
  return dlg;
}
