import { get, post } from '../api.js';
import { h, pageHeader, buildForm, toast, alertBox, formDialog, openDialog, fmtDate, nextId, stripSpaces, closeDialog, getDensity, setDensity, announce } from '../ui.js';
import { icon } from '../icons.js';
import { go } from '../router.js';
import { qrBlock, recoveryCodesBlock } from '../mfaUi.js';


// ---------------- Two-factor authentication card ----------------
async function mfaCard(ctx) {
  const wrap = (...kids) => h('div', { class: 'card mt-4' }, h('h2', { class: 'section-title' }, 'Two-factor authentication'), ...kids);

  // While a temporary password is still in use, the server does not answer MFA requests, so we do not ask.
  if (ctx.state.mustChange) {
    return wrap(alertBox('info', h('strong', null, 'Change your temporary password first. '), 'Then you can manage two-factor authentication here.'));
  }
  let s;
  try { s = await get('/api/auth/mfa/status'); }
  catch (e) { return wrap(alertBox('danger', e.message)); }          // a problem here must not break the rest of the page

  if (!s.enabled) {
    return wrap(
      h('p', null, h('span', { class: 'badge badge-warn' }, icon('alert', { size: 14 }), 'Turned off')),
      h('p', { class: 'muted mt-2' }, s.required
        ? 'Two-factor authentication is required. You will be asked to set it up the next time you sign in.'
        : 'Your account is not using two-factor authentication. It is not required at the moment.'));
  }

  const left = s.recoveryCodesRemaining;
  return wrap(
    left <= 2 ? alertBox('warn', h('strong', null, left === 0 ? 'You have no recovery codes left. ' : `Only ${left} recovery code${left === 1 ? '' : 's'} left. `), 'Create new ones so you can still sign in if you lose your phone.') : null,
    h('dl', { class: 'kv' },
      h('div', null, h('dt', null, 'Status'), h('dd', null, h('span', { class: 'badge badge-success' }, icon('checkCircle', { size: 14 }), 'Turned on'))),
      h('div', null, h('dt', null, 'Set up on'), h('dd', null, fmtDate(s.enrolledAt))),
      h('div', null, h('dt', null, 'Recovery codes left'), h('dd', null, `${left} of 10`))),
    h('div', { class: 'btn-row mt-5' },
      h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => regenerateCodes(ctx) }, 'Create new recovery codes'),
      h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => replaceAuthenticator(ctx) }, 'Replace authenticator')),
    h('p', { class: 'muted mt-4' }, 'Lost your phone and your recovery codes? Contact an administrator. They confirm who you are first, and the reset is recorded in the audit log.'));
}

// Both sensitive actions ask for the password AND a current code again.
const reauthFields = [
  { name: 'password', label: 'Your password', type: 'password', required: true, autocomplete: 'current-password' },
  { name: 'code', label: 'Current code from your authenticator app', required: true, maxlength: 7, autocomplete: 'one-time-code', hint: 'If it is refused straight after another action, wait for the code to change and try again.' },
];

// 1) New recovery codes: ask again -> show the new codes once -> refresh the card
function regenerateCodes(ctx) {
  let codes = null;
  const dlg = formDialog({
    title: 'Create new recovery codes', submitLabel: 'Create new codes',
    intro: 'Your old recovery codes stop working as soon as you create new ones.',
    fields: reauthFields,
    onSubmit: async (v) => { codes = (await post('/api/auth/mfa/recovery-codes/regenerate', { password: v.password, code: stripSpaces(v.code) })).recoveryCodes; },
  });
  dlg.addEventListener('close', () => { if (codes) showNewCodes(ctx, codes); });   // open the second dialog after the first one has closed
}

function showNewCodes(ctx, codes) {
  const boxId = nextId('saved');
  const box = h('input', { type: 'checkbox', id: boxId });
  const done = h('button', { type: 'button', class: 'btn btn-primary', disabled: true, onClick: closeDialog }, 'Done');
  box.addEventListener('change', () => { done.disabled = !box.checked; });
  const dlg = openDialog({
    title: 'Your new recovery codes', wide: true, actions: [done],
    onClose: () => ctx.reload(),
    content: h('div', null,
      alertBox('warn', h('strong', null, 'These codes are shown only once. '), 'Your old codes no longer work. Save these now, somewhere safe and away from your password.'),
      recoveryCodesBlock(codes, `Haven (${ctx.user.email})`),
      h('div', { class: 'check-row' }, box, h('label', { for: boxId }, 'I have saved my new recovery codes in a safe place'))),
  });
  dlg.addEventListener('cancel', (e) => { if (!box.checked) e.preventDefault(); });         // Esc does not close it before the codes are saved
}

// 2) New authenticator: ask again -> scan the new QR code -> prove it works with a code from it
function replaceAuthenticator(ctx) {
  let info = null;
  const dlg = formDialog({
    title: 'Replace authenticator', submitLabel: 'Continue',
    intro: 'Use this when you have a new phone or want to start fresh. Your current authenticator keeps working until you confirm the new one.',
    fields: reauthFields,
    onSubmit: async (v) => { info = await post('/api/auth/mfa/replace/start', { password: v.password, code: stripSpaces(v.code) }); },
  });
  dlg.addEventListener('close', () => { if (info) confirmReplacement(ctx, info); });
}

function confirmReplacement(ctx, info) {
  formDialog({
    title: 'Scan the new QR code', submitLabel: 'Confirm new authenticator',
    intro: 'In your authenticator app, add a new account and scan this QR code. Then type the 6-digit code that the NEW entry shows. After you confirm, the old entry stops working and you can delete it from the app.',
    extra: qrBlock(info),
    fields: [{ name: 'code', label: 'Code from the new entry', required: true, maxlength: 7, autocomplete: 'one-time-code' }],
    onSubmit: async (v) => { await post('/api/auth/mfa/replace/confirm', { code: stripSpaces(v.code) }); toast('Authenticator replaced.'); ctx.reload(); },
  });
}

// The same five rules as backend/validators/password.js, shown while typing
const RULES = [['At least 12 characters', (p) => p.length >= 12], ['An upper-case letter', (p) => /[A-Z]/.test(p)],
  ['A lower-case letter', (p) => /[a-z]/.test(p)], ['A number', (p) => /[0-9]/.test(p)], ['A symbol', (p) => /[^A-Za-z0-9]/.test(p)]];
function strengthMeter(input) {
  const bars = RULES.map(() => h('span'));
  const items = RULES.map(([label]) => h('li', null, icon('minus', { size: 16 }), h('span', null, label)));
  const summary = h('p', { class: 'sr-only', 'aria-live': 'polite' });
  const update = () => {
    const met = RULES.map(([, test]) => test(input.value));
    const n = met.filter(Boolean).length;
    bars.forEach((b, i) => b.classList.toggle('on', i < n));
    items.forEach((li, i) => { li.classList.toggle('ok', met[i]); li.firstChild.replaceWith(icon(met[i] ? 'checkCircle' : 'minus', { size: 16 })); });
    summary.textContent = input.value ? `${n} of 5 password rules met` : '';
  };
  input.addEventListener('input', update);
  input.form && input.form.addEventListener('reset', () => setTimeout(update, 0));
  return h('div', { class: 'pw-meter' }, h('div', { class: 'pw-bar', 'aria-hidden': 'true' }, bars), h('ul', { class: 'pw-rules' }, items), summary);
}

async function render(ctx) {
  const form = buildForm([
    { name: 'currentPassword', label: 'Current password', type: 'password', required: true, autocomplete: 'current-password' },
    { name: 'newPassword', label: 'New password', type: 'password', required: true, autocomplete: 'new-password',
      hint: 'At least 12 characters, with an upper-case letter, a lower-case letter, a number and a symbol. It cannot be one of your last 5 passwords.' },
    { name: 'confirm', label: 'Confirm new password', type: 'password', required: true, autocomplete: 'new-password' },
  ]);
  const btn = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Change password');
  form.el.append(btn);
  form.el.elements.newPassword.closest('.field').after(strengthMeter(form.el.elements.newPassword));
  form.el.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!form.validate()) return;
    const v = form.values();
    if (v.newPassword !== v.confirm) { form.showErrors(['The new password and its confirmation do not match.']); return; }
    btn.disabled = true; btn.setAttribute('aria-busy', 'true');
    try {
      await post('/api/auth/change-password', { currentPassword: v.currentPassword, newPassword: v.newPassword });
      toast('Password changed.');
      const wasLocked = ctx.state.mustChange;
      ctx.state.clearMustChange();
      form.el.reset();
      if (wasLocked) go('/dashboard');
    } catch (err) { form.showErrors([err.message || 'Something went wrong. Please try again.']); }
    finally { btn.disabled = false; btn.removeAttribute('aria-busy'); }
  });
  const mfaSection = await mfaCard(ctx);
  ctx.setTitle('Account');
  return h('div', null,
    pageHeader({ title: 'Your account', description: 'Your details, password and two-factor authentication.' }),
    ctx.state.mustChange ? alertBox('warn', h('strong', null, 'Please choose a new password. '), 'You are using a temporary password. Set your own before continuing.') : null,
    h('div', { class: 'two-col' },
      h('div', { class: 'card' }, h('h2', { class: 'section-title' }, 'Details'),
        h('dl', { class: 'kv kv-single' },
          h('div', null, h('dt', null, 'Name'), h('dd', null, ctx.user.name)),
          h('div', null, h('dt', null, 'Email'), h('dd', null, ctx.user.email)),
          h('div', null, h('dt', null, 'Role'), h('dd', null, ctx.user.role)))),
      h('div', { class: 'card' }, h('h2', { class: 'section-title' }, 'Change password'), form.el)),
    mfaSection, displayCard());
}

// Display settings (S6): table spacing, saved in this browser only
function displayCard() {
  const current = getDensity();
  const choice = (value, label, hint) => {
    const id = nextId('density');
    return h('div', { class: 'check-row' },
      h('input', { id, type: 'radio', name: 'density', value, checked: current === value,
        onChange: () => { setDensity(value); announce(`Table spacing set to ${label.toLowerCase()}.`); } }),
      h('label', { for: id }, label, h('span', { class: 'field-hint' }, hint)));
  };
  return h('div', { class: 'card mt-4' }, h('h2', { class: 'section-title' }, 'Display'),
    h('fieldset', { class: 'plain-fieldset' }, h('legend', null, 'Table spacing'),
      choice('comfortable', 'Comfortable', 'More space between rows. Easier to read.'),
      choice('compact', 'Compact', 'Less space between rows. More rows on screen.')),
    h('p', { class: 'field-hint' }, 'Saved in this browser only.'));
}

export const routes = [{ path: '/account', title: 'Account', roles: null, render }];
