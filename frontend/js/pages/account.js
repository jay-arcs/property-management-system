import { post } from '../api.js';
import { h, pageHeader, buildForm, toast, alertBox } from '../ui.js';
import { go } from '../router.js';

async function render(ctx) {
  const form = buildForm([
    { name: 'currentPassword', label: 'Current password', type: 'password', required: true, autocomplete: 'current-password' },
    { name: 'newPassword', label: 'New password', type: 'password', required: true, autocomplete: 'new-password',
      hint: 'At least 12 characters, with an upper-case letter, a lower-case letter, a number and a symbol.' },
    { name: 'confirm', label: 'Confirm new password', type: 'password', required: true, autocomplete: 'new-password' },
  ]);
  const btn = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Change password');
  form.el.append(btn);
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
    } catch (err) { form.showErrors([err.message]); }
    finally { btn.disabled = false; btn.removeAttribute('aria-busy'); }
  });
  ctx.setTitle('Account');
  return h('div', null,
    pageHeader({ title: 'Your account', description: 'Your details and password.' }),
    ctx.state.mustChange ? alertBox('warn', h('strong', null, 'Please choose a new password. '), 'You are using a temporary password. Set your own before continuing.') : null,
    h('div', { class: 'two-col' },
      h('div', { class: 'card' }, h('h2', { class: 'section-title' }, 'Details'),
        h('dl', { class: 'kv', style: 'grid-template-columns:1fr' },
          h('div', null, h('dt', null, 'Name'), h('dd', null, ctx.user.name)),
          h('div', null, h('dt', null, 'Email'), h('dd', null, ctx.user.email)),
          h('div', null, h('dt', null, 'Role'), h('dd', null, ctx.user.role)))),
      h('div', { class: 'card' }, h('h2', { class: 'section-title' }, 'Change password'), form.el)));
}

export const routes = [{ path: '/account', title: 'Account', roles: null, render }];
