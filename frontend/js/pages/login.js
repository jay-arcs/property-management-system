import { api, setCsrf } from '../api.js';
import { h, alertBox, nextId } from '../ui.js';
import { icon } from '../icons.js';

export function renderLogin({ message, onSuccess }) {
  const emailId = nextId('email'), pwId = nextId('pw');
  const err = h('div', { role: 'alert', tabindex: '-1' });
  const btn = h('button', { type: 'submit', class: 'btn btn-primary', style: 'width:100%' }, 'Sign in');
  const form = h('form', { novalidate: true },
    err,
    h('div', { class: 'field' }, h('label', { for: emailId }, 'Email address'),
      h('input', { id: emailId, name: 'email', type: 'email', autocomplete: 'username', required: true })),
    h('div', { class: 'field' }, h('label', { for: pwId }, 'Password'),
      h('input', { id: pwId, name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
    btn);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.replaceChildren();
    const email = form.email.value.trim(), password = form.password.value;
    if (!email || !password) { err.replaceChildren(alertBox('danger', 'Enter your email address and password.')); err.focus(); return; }
    btn.disabled = true; btn.setAttribute('aria-busy', 'true'); btn.textContent = 'Signing in…';
    try {
      const data = await api('POST', '/api/auth/login', { email, password });
      setCsrf(data.csrfToken);
      onSuccess(data);
    } catch (ex) {
      err.replaceChildren(alertBox('danger', ex.message));
      err.focus();
      btn.disabled = false; btn.removeAttribute('aria-busy'); btn.textContent = 'Sign in';
    }
  });
  return h('div', { class: 'auth' },
    h('div', { class: 'auth-brand' },
      h('div', { class: 'brand' }, h('span', { class: 'brand-mark' }, icon('building', { size: 22 })), h('span', null, 'Haven')),
      h('h1', null, 'Property management, all in one place.'),
      h('p', null, 'Track units, leases, rent and maintenance for every property you look after.')),
    h('main', { id: 'main', class: 'auth-panel', tabindex: '-1' },
      h('div', { class: 'auth-card' },
        h('h2', null, 'Sign in'),
        h('p', { class: 'muted', style: 'margin-bottom:1.25rem' }, 'Use the account provided by your administrator.'),
        message ? alertBox('info', message) : null,
        form,
        h('p', { class: 'demo-note' }, 'Forgot your password? Ask an administrator to reset it for you.'),
        h('p', { class: 'demo-note' }, h('a', { href: '/' }, '← Back to the home page')))));
}
