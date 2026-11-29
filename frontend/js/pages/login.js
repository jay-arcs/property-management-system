import { api, setCsrf } from '../api.js';
import { h, alertBox, nextId, loading } from '../ui.js';
import { icon } from '../icons.js';
import { qrBlock, recoveryCodesBlock } from '../mfaUi.js';

// The server sends these 401 codes when the half-finished sign-in (password done, code not yet entered) is gone.
const EXPIRED_CODES = ['MFA_SESSION_EXPIRED', 'MFA_NOT_PENDING'];
const EXPIRED_MESSAGE = 'Your sign-in session expired. Please sign in again.';

// The sign-in card is a small state machine: password -> authenticator code -> (or) recovery code,
// and for a brand-new account: password -> set up the authenticator -> save recovery codes.
// Everything is drawn inside one <div class="auth-card">, so the page around it never changes.
export function renderLogin({ message, onSuccess }) {
  let lastEmail = '';                                   // remembered only to pre-fill the email box when the user goes back
  const card = h('div', { class: 'auth-card' });
  const focusSoon = (el) => setTimeout(() => { if (el && el.isConnected) el.focus(); }, 0);
  const setCard = (...nodes) => { card.className = 'auth-card'; card.replaceChildren(...nodes.filter(Boolean)); };
  const setWide = () => card.classList.add('wide');       // the setup screens need more room for the QR code
  const busy = (btn, text) => { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); btn.textContent = text; };
  const idle = (btn, text) => { btn.disabled = false; btn.removeAttribute('aria-busy'); btn.textContent = text; };

  // "Back to sign in": end the half-finished sign-in on the server, then show the password step again.
  async function cancelAndBack(note) {
    try { await api('POST', '/api/auth/mfa/cancel'); } catch { /* the pending sign-in may already be gone */ }
    setCsrf(null);
    showPassword(note);
  }

  // ---------------- step 1: email and password ----------------
  function showPassword(note) {
    const emailId = nextId('email'), pwId = nextId('pw');
    const err = h('div', { role: 'alert', tabindex: '-1' });
    const btn = h('button', { type: 'submit', class: 'btn btn-primary', style: 'width:100%' }, 'Sign in');
    const form = h('form', { novalidate: true },
      err,
      h('div', { class: 'field' }, h('label', { for: emailId }, 'Email address'),
        h('input', { id: emailId, name: 'email', type: 'email', autocomplete: 'username', required: true, value: lastEmail })),
      h('div', { class: 'field' }, h('label', { for: pwId }, 'Password'),
        h('input', { id: pwId, name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
      btn);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.replaceChildren();
      const email = form.email.value.trim(), password = form.password.value;
      if (!email || !password) { err.replaceChildren(alertBox('danger', 'Enter your email address and password.')); err.focus(); return; }
      lastEmail = email;
      busy(btn, 'Signing in…');
      try {
        const data = await api('POST', '/api/auth/login', { email, password });
        setCsrf(data.csrfToken);
        if (data.mfaRequired) {                         // password was right, but a code is still needed
          if (data.stage === 'verify') showCode(); else showEnroll();
        } else onSuccess(data);
      } catch (ex) {
        err.replaceChildren(alertBox('danger', ex.message));
        err.focus();
        idle(btn, 'Sign in');
      }
    });
    setCard(
      h('h2', null, 'Sign in'),
      h('p', { class: 'muted', style: 'margin-bottom:1.25rem' }, 'Use the account provided by your administrator.'),
      note ? alertBox('info', note) : null,
      form,
      h('p', { class: 'demo-note' }, 'Forgot your password? Ask an administrator to reset it for you.'),
      h('p', { class: 'demo-note' }, h('a', { href: '/' }, '← Back to the home page')));
    focusSoon(form.email);
  }

  // Shared by the code step and the recovery step: one input, one button, one error area.
  function codeForm({ title, intro, label, hint, inputProps, buttonText, check, prepare, url, links, footnote }) {
    const inputId = nextId('code'), hintId = nextId('hint');
    const err = h('div', { role: 'alert', tabindex: '-1' });
    const input = h('input', { id: inputId, name: 'code', type: 'text', class: 'code-input', required: true, 'aria-describedby': hintId, ...inputProps });
    const btn = h('button', { type: 'submit', class: 'btn btn-primary', style: 'width:100%' }, buttonText);
    const form = h('form', { novalidate: true },
      err,
      h('div', { class: 'field' }, h('label', { for: inputId }, label), input, h('p', { class: 'field-hint', id: hintId }, hint)),
      btn);
    const fail = (text) => { err.replaceChildren(alertBox('danger', text)); input.value = ''; input.focus(); };
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.replaceChildren();
      const problem = check(input.value);                // client-side shape check only; the server decides if the code is right
      if (problem) { err.replaceChildren(alertBox('danger', problem)); input.focus(); return; }
      busy(btn, 'Checking…');
      try {
        const data = await api('POST', url, { code: prepare(input.value) });
        setCsrf(data.csrfToken);
        onSuccess(data);                                 // data carries user and mustChangePassword (and recoveryCodesRemaining for recovery codes)
      } catch (ex) {
        if (EXPIRED_CODES.includes(ex.code)) { setCsrf(null); showPassword(EXPIRED_MESSAGE); return; }
        idle(btn, buttonText);
        fail(ex.message);                                // wrong code (401), locked (423), too many attempts (429)...
      }
    });
    setCard(
      h('span', { 'aria-hidden': 'true', style: 'display:inline-block;color:var(--teal-700);margin-bottom:.5rem' }, icon('shield', { size: 32 })),
      h('h2', null, title),
      h('p', { class: 'muted', style: 'margin-bottom:1.25rem' }, intro),
      form,
      h('div', { class: 'auth-links' }, links),
      footnote ? h('p', { class: 'demo-note' }, footnote) : null);
    focusSoon(input);
  }

  const linkButton = (text, onClick) => h('button', { type: 'button', class: 'linkbtn', onClick }, text);

  // ---------------- step 2a: authenticator code ----------------
  function showCode() {
    codeForm({
      title: 'Two-factor verification',
      intro: 'Enter the 6-digit code from your authenticator app to finish signing in.',
      label: 'Authentication code',
      hint: 'The code changes every 30 seconds.',
      inputProps: { inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '7' },
      buttonText: 'Verify and sign in',
      check: (v) => (/^\d{6}$/.test(v.replace(/\s+/g, '')) ? null : 'Enter the 6-digit code from your authenticator app.'),
      prepare: (v) => v.replace(/\s+/g, ''),                  // "123 456" is sent as "123456"
      url: '/api/auth/mfa/verify',
      links: [linkButton('Use a recovery code instead', showRecovery), linkButton('Back to sign in', () => cancelAndBack())],
      footnote: 'Lost your phone and your recovery codes? Ask an administrator to reset your two-factor authentication.',
    });
  }

  // ---------------- step 2b: recovery code ----------------
  function showRecovery() {
    codeForm({
      title: 'Use a recovery code',
      intro: 'Enter one of the recovery codes you saved when you set up two-factor authentication. Each code works only once.',
      label: 'Recovery code',
      hint: 'Ten letters and numbers, for example K7QX2-M9PRA. Capital letters and the dash are optional.',
      inputProps: { autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'XXXXX-XXXXX', maxlength: '20' },
      buttonText: 'Sign in with recovery code',
      check: (v) => (v.toUpperCase().replace(/[^A-Z0-9]/g, '').length === 10 ? null : 'A recovery code has 10 letters and numbers, like K7QX2-M9PRA.'),
      prepare: (v) => v.trim(),                                // the server ignores case, spaces and the dash
      url: '/api/auth/mfa/recovery',
      links: [linkButton('Use my authenticator code instead', showCode), linkButton('Back to sign in', () => cancelAndBack())],
    });
  }

  // ---------------- step 3a: first-time setup (new account) ----------------
  // The server only allows this while the password step is done and the account has no authenticator yet.
  async function showEnroll() {
    setCard(h('h2', null, 'Set up two-factor authentication'), loading('Preparing your setup…'));
    let info;
    try { info = await api('GET', '/api/auth/mfa/setup'); }
    catch (ex) {
      if (EXPIRED_CODES.includes(ex.code)) { setCsrf(null); showPassword(EXPIRED_MESSAGE); return; }
      setCard(
        h('h2', null, 'Set up two-factor authentication'),
        alertBox('danger', ex.message),
        h('div', { class: 'auth-links' }, linkButton('Try again', () => showEnroll()), linkButton('Back to sign in', () => cancelAndBack())));
      return;
    }

    const inputId = nextId('code'), hintId = nextId('hint');
    const err = h('div', { role: 'alert', tabindex: '-1' });
    const input = h('input', { id: inputId, name: 'code', type: 'text', class: 'code-input', required: true, inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '7', 'aria-describedby': hintId });
    const btn = h('button', { type: 'submit', class: 'btn btn-primary', style: 'width:100%' }, 'Turn on and continue');
    const form = h('form', { novalidate: true },
      err,
      h('div', { class: 'field' }, h('label', { for: inputId }, 'Enter the 6-digit code shown in the app'), input,
        h('p', { class: 'field-hint', id: hintId }, 'The app shows a new code every 30 seconds.')),
      btn);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.replaceChildren();
      const code = input.value.replace(/\s+/g, '');
      if (!/^\d{6}$/.test(code)) { err.replaceChildren(alertBox('danger', 'Enter the 6-digit code from your authenticator app.')); input.focus(); return; }
      busy(btn, 'Checking…');
      try {
        const data = await api('POST', '/api/auth/mfa/enroll', { code });
        setCsrf(data.csrfToken);
        showSavedCodes(data);                            // the sign-in is already complete on the server; the codes must be saved first
      } catch (ex) {
        if (EXPIRED_CODES.includes(ex.code)) { setCsrf(null); showPassword(EXPIRED_MESSAGE); return; }
        idle(btn, 'Turn on and continue');
        err.replaceChildren(alertBox('danger', ex.message));
        input.value = ''; input.focus();
      }
    });

    const heading = h('h2', { tabindex: '-1', style: 'outline:none' }, 'Set up two-factor authentication');
    setCard(
      h('span', { 'aria-hidden': 'true', style: 'display:inline-block;color:var(--teal-700);margin-bottom:.5rem' }, icon('shield', { size: 32 })),
      heading,
      h('p', { class: 'muted' }, 'Your account needs a second step when you sign in. It takes about a minute.'),
      h('ol', { class: 'steps' },
        h('li', null, 'Install an authenticator app on your phone, for example Google Authenticator or Microsoft Authenticator.'),
        h('li', null, 'In the app, add a new account and scan this QR code.', qrBlock(info)),
        h('li', null, form)),
      h('div', { class: 'auth-links' }, linkButton('Back to sign in', () => cancelAndBack())));
    setWide();
    focusSoon(heading);
  }

  // ---------------- step 3b: save the recovery codes (shown only once) ----------------
  function showSavedCodes(data) {
    const { recoveryCodes, ...signedIn } = data;         // the codes are kept only on this screen, never passed on to the rest of the app
    // The server shows the codes one time only, so warn the user before they leave or refresh this page.
    const guard = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', guard);

    const boxId = nextId('saved');
    const box = h('input', { type: 'checkbox', id: boxId });
    const go = h('button', { type: 'button', class: 'btn btn-primary', style: 'width:100%', disabled: true }, 'Continue to Haven');
    box.addEventListener('change', () => { go.disabled = !box.checked; });
    go.addEventListener('click', () => {
      if (!box.checked) return;
      window.removeEventListener('beforeunload', guard);
      onSuccess(signedIn);
    });

    const heading = h('h2', { tabindex: '-1', style: 'outline:none' }, 'Save your recovery codes');
    setCard(
      h('span', { 'aria-hidden': 'true', style: 'display:inline-block;color:var(--teal-700);margin-bottom:.5rem' }, icon('shield', { size: 32 })),
      heading,
      alertBox('warn', h('strong', null, 'These codes are shown only once. '),
        'If you lose your phone, each code lets you sign in one time. Keep them somewhere safe, away from your password. Do not refresh or close this page until you have saved them.'),
      recoveryCodesBlock(recoveryCodes, `Haven (${data.user && data.user.email ? data.user.email : 'your account'})`),
      h('div', { class: 'check-row' }, box, h('label', { for: boxId }, 'I have saved my recovery codes in a safe place')),
      go);
    setWide();
    focusSoon(heading);
  }

  showPassword(message);

  return h('div', { class: 'auth' },
    h('div', { class: 'auth-brand' },
      h('div', { class: 'brand' }, h('span', { class: 'brand-mark' }, icon('building', { size: 22 })), h('span', null, 'Haven')),
      h('h1', null, 'Property management, all in one place.'),
      h('p', null, 'Track units, leases, rent and maintenance for every property you look after.')),
    h('main', { id: 'main', class: 'auth-panel', tabindex: '-1' }, card));
}
