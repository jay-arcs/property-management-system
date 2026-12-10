// NEW in P3 (Delivery 3): the shared two-column layout of the sign-in page (app.html) and the registration page
// (register.html). Left: the navy brand panel. Right: the page's own card inside <main>.
// Layout only: the forms, their checks and the sign-in, MFA and registration flows stay in login.js and register.js.
import { h } from './ui.js';
import { icon } from './icons.js';

// points: short lines shown in the brand panel; numbered: show them as numbered steps instead of check marks.
export function authLayout({ headline, lead, points = [], numbered = false, card }) {
  const list = points.length
    ? h(numbered ? 'ol' : 'ul', { class: `auth-points${numbered ? ' auth-steps' : ''}` }, points.map((p) =>
        h('li', null, numbered ? null : h('span', { class: 'auth-point-icon', 'aria-hidden': 'true' }, icon('checkCircle', { size: 20 })), h('span', null, p))))
    : null;
  return h('div', { class: 'auth' },
    h('div', { class: 'auth-brand' },
      h('div', { class: 'brand' }, h('span', { class: 'brand-mark' }, icon('building', { size: 22 })), h('span', null, 'Haven')),
      h('div', { class: 'auth-brand-body' }, h('h1', null, headline), lead ? h('p', { class: 'auth-lead' }, lead) : null, list),
      h('p', { class: 'auth-brand-foot' }, 'Property Rental & Management')),
    h('main', { id: 'main', class: 'auth-panel', tabindex: '-1' }, card));
}
