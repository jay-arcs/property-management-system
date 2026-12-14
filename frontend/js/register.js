import { get, post, ApiError } from './api.js';
import { h, buildForm, alertBox, statusBadge, fmtDate, fmtDateTime } from './ui.js';
import { icon } from './icons.js';
import { copyText } from './mfaUi.js';
import { authLayout } from './authLayout.js';

const app = document.getElementById('app');
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const errList = (e) => (e instanceof ApiError ? (e.details && e.details.length ? e.details : [e.message]) : ['Something went wrong. Please try again.']);
const linkButton = (text, onClick) => h('button', { type: 'button', class: 'linkbtn', onClick }, text);
const busy = (btn) => { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); };
const idle = (btn) => { btn.disabled = false; btn.removeAttribute('aria-busy'); };

const emailField = { name: 'email', label: 'Email address', type: 'email', required: true, maxlength: 255, autocomplete: 'email', hint: 'You will use this email to sign in after approval.' };
const personFields = [
  { name: 'full_name', label: 'Full name', required: true, maxlength: 150, autocomplete: 'name' },
  { name: 'phone', label: 'Phone number', type: 'tel', required: true, maxlength: 30, autocomplete: 'tel', hint: 'Digits, spaces, + ( ) and - only.' },
  { name: 'birth_date', label: 'Date of birth', type: 'date', required: true, max: today(), hint: 'You must be at least 18 years old to register.' },
  { name: 'address_prev', label: 'Previous address', maxlength: 255, hint: 'Optional' },
  { name: 'emergency_contact_name', label: 'Emergency contact name', maxlength: 150, hint: 'Optional' },
  { name: 'emergency_contact_phone', label: 'Emergency contact phone', type: 'tel', maxlength: 30, hint: 'Optional' },
];

// Moves the built fields into titled sections (validation is unchanged: it works on the inputs, not the layout)
const SECTIONS = [['Account', ['email']], ['Personal details', ['full_name', 'phone', 'birth_date']],
  ['Address and emergency contact (optional)', ['address_prev', 'emergency_contact_name', 'emergency_contact_phone']]];
function groupFields(formEl) {
  for (const [title, names] of SECTIONS) {
    const fields = names.map((n) => formEl.elements[n] && formEl.elements[n].closest('.field')).filter(Boolean);
    if (!fields.length) continue;
    const set = h('fieldset', { class: 'form-group' }, h('legend', null, title));
    fields[0].before(set);
    set.append(...fields);
  }
}

// The age rule comes from the server (its date, not this computer's). The server checks it again on every submission.
let ageRule = null;
const ageProblem = (v) => (ageRule && v.birth_date && v.birth_date > ageRule.latest_birth_date ? `You must be at least ${ageRule.minimum_age} years old to register.` : null);

function layout(...nodes) {
  document.title = 'Register as a tenant · Haven';
  // CHANGED in P3: the brand panel and page frame come from the shared authLayout (same as the sign-in page).
  app.replaceChildren(authLayout({
    headline: 'Register as a tenant',
    lead: 'Send your details once. An administrator reviews them and creates your tenant account.',
    points: ['Send your details with this form.', 'An administrator reviews them.', 'Sign in with the temporary password we email you, then choose your own.'],
    photo: 'register',
    numbered: true,
    alignTop: true, // the form is long, so the brand panel stays one window tall and in view while it scrolls
    card: h('div', { class: 'auth-card wide' }, ...nodes),
  }));
  const heading = app.querySelector('h2');
  if (heading) { heading.setAttribute('tabindex', '-1'); heading.classList.add('focus-heading'); heading.focus(); }
  window.scrollTo(0, 0);
}
const homeLinks = (...extra) => h('div', { class: 'auth-links' }, ...extra, h('a', { href: '/' }, '← Back to the home page'), h('a', { href: 'app.html' }, 'Sign in'));

// ---------------- 1. registration form ----------------
function showForm() {
  const form = buildForm([emailField, ...personFields]);
  groupFields(form.el);
  const btn = h('button', { type: 'submit', class: 'btn btn-primary w-full' }, 'Submit registration');
  form.el.append(btn);
  form.el.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!form.validate()) return;
    const v = form.values();
    const tooYoung = ageProblem(v);
    if (tooYoung) { form.showErrors([tooYoung]); return; }
    busy(btn);
    try { const r = await post('/api/registrations', v); showSubmitted(r.data, false); }
    catch (err) { form.showErrors(errList(err)); idle(btn); }
  });
  layout(
    h('h2', null, 'Tenant registration'),
    h('p', { class: 'muted mb-5' }, 'Fields marked * are required. You must be at least 18 years old. Your registration is not an application for a unit. After you are approved, you can sign in and apply for a vacant unit.'),
    form.el,
    homeLinks(linkButton('Already registered? Check your registration status', () => showStatus())));
}

// ---------------- 2. reference number ----------------
function showSubmitted(data, again) {
  layout(
    h('h2', null, again ? 'Corrections sent' : 'Registration received'),
    alertBox('success', again ? 'Your corrected registration is back in the review queue.' : 'Your registration is waiting for administrator review.'),
    h('div', { class: 'ref-card' },
      h('span', { class: 'stat-icon tile-green', 'aria-hidden': 'true' }, icon('checkCircle', { size: 24 })),
      h('p', { class: 'ref-label' }, 'Your reference number'),
      h('code', { class: 'ref-number' }, data.reference_no),
      h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onClick: () => copyText(data.reference_no, 'Reference number copied.') }, icon('copy', { size: 16 }), 'Copy reference number')),
    h('p', { class: 'muted my-4' }, 'Keep it safe. You need this number and your email address to check the status. If the registration is approved, a temporary password is sent to your email address. You will choose your own password when you first sign in.'),
    homeLinks(linkButton('Check my registration status', () => showStatus())));
}

// ---------------- 3. status check ----------------
function showStatus(note) {
  const form = buildForm([
    { name: 'reference_no', label: 'Reference number', required: true, maxlength: 20, hint: 'For example REG-ABCD2345' },
    { name: 'email', label: 'Email address', type: 'email', required: true, maxlength: 255, autocomplete: 'email' },
  ]);
  const btn = h('button', { type: 'submit', class: 'btn btn-primary w-full' }, 'Check status');
  form.el.append(btn);
  form.el.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!form.validate()) return;
    busy(btn);
    const v = form.values();
    try { const r = await post('/api/registrations/status', v); showResult(r.data, v.email); }
    catch (err) { form.showErrors(errList(err)); idle(btn); }
  });
  layout(
    h('h2', null, 'Check registration status'),
    note ? alertBox('info', note) : null,
    h('p', { class: 'muted mb-5' }, 'Enter the reference number you received and the email address you registered with.'),
    form.el,
    homeLinks(linkButton('Register as a tenant', showForm)));
}

function showResult(d, email) {
  const MESSAGES = {
    'Pending Approval': 'Your registration is waiting for administrator review. Please check again later.',
    'Needs Correction': 'The administrator asked you to correct your details. Update them and send the registration again.',
    'Approved': 'Your registration was approved. A temporary password was sent to your email address (check the spam folder too). Sign in with your email address and choose your own password.',
    'Rejected': 'Your registration was not approved.',
  };
  const actions = [];
  if (d.status === 'Needs Correction') actions.push(h('button', { type: 'button', class: 'btn btn-primary', onClick: () => showCorrection(d, email) }, 'Update and resubmit'));
  if (d.status === 'Approved') actions.push(h('a', { class: 'btn btn-primary', href: 'app.html' }, 'Go to sign in'));
  if (d.status === 'Rejected') actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: showForm }, 'Submit a new registration'));
  layout(
    h('h2', null, 'Registration status'),
    h('dl', { class: 'kv mb-4' },
      h('div', null, h('dt', null, 'Reference number'), h('dd', null, d.reference_no)),
      h('div', null, h('dt', null, 'Status'), h('dd', null, statusBadge(d.status))),
      h('div', null, h('dt', null, 'Submitted'), h('dd', null, fmtDate(d.submitted_at))),
      d.reviewed_at ? h('div', null, h('dt', null, 'Last reviewed'), h('dd', null, fmtDateTime(d.reviewed_at))) : null),
    alertBox(d.status === 'Rejected' ? 'danger' : d.status === 'Approved' ? 'success' : d.status === 'Needs Correction' ? 'warn' : 'info', MESSAGES[d.status]),
    d.review_notes ? h('div', { class: 'mb-4' }, h('h3', { class: 'mb-1' }, 'Message from the administrator'), h('p', null, d.review_notes)) : null,
    actions.length ? h('div', { class: 'btn-row mb-4' }, actions) : null,
    homeLinks(linkButton('Check another registration', () => showStatus())));
}

// ---------------- 4. correct and resubmit ----------------
function showCorrection(d, email) {
  const form = buildForm(personFields, d);
  groupFields(form.el);
  const btn = h('button', { type: 'submit', class: 'btn btn-primary w-full' }, 'Send corrected registration');
  form.el.append(btn);
  form.el.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!form.validate()) return;
    const v = form.values();
    const tooYoung = ageProblem(v);
    if (tooYoung) { form.showErrors([tooYoung]); return; }
    busy(btn);
    try { const r = await post('/api/registrations/resubmit', { reference_no: d.reference_no, email, ...v }); showSubmitted(r.data, true); }
    catch (err) { form.showErrors(errList(err)); idle(btn); }
  });
  layout(
    h('h2', null, 'Update your registration'),
    d.review_notes ? alertBox('warn', h('strong', null, 'The administrator wrote: '), d.review_notes) : null,
    h('p', { class: 'muted mb-5' }, `Reference ${d.reference_no}. Your email address cannot be changed. If you need a different one, submit a new registration after this one is closed.`),
    form.el,
    homeLinks(linkButton('Back to status', () => showResult(d, email))));
}

(async function start() {
  try {
    ageRule = (await get('/api/registrations/requirements')).data;
    const dob = personFields.find((f) => f.name === 'birth_date');
    dob.max = ageRule.latest_birth_date;                      // the date picker stops at the newest allowed birth date
  } catch { /* the server still enforces the rule */ }
  if (location.hash === '#status') showStatus(); else showForm();
})();
