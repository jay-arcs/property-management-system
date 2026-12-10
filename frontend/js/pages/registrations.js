// Administrator: review tenant registrations (approve, reject, request corrections).
import { get, post, qs } from '../api.js';
import { h, pageHeader, dataTable, pager, statusBadge, formDialog, toast, fmtDate, fmtDateTime, alertBox, listHref, rememberList,
  tempPasswordDialog, textBlock, filterBar, isFiltered, resultsCount, listEmpty } from '../ui.js';
import { icon } from '../icons.js';
import { go } from '../router.js';

const ADMIN = ['Administrator'];
const STATUSES = ['Pending Approval', 'Needs Correction', 'Approved', 'Rejected'];

async function renderList(ctx) {
  rememberList('/admin/registrations');
  const q = ctx.query, page = Math.max(1, parseInt(q.page, 10) || 1);
  const res = await get('/api/admin/registrations' + qs({ status: q.status, search: q.search, page, limit: 10 }));
  const filters = filterBar({ label: 'Filter registrations', path: '/admin/registrations', query: q, fields: [
    { name: 'search', label: 'Search', kind: 'search', placeholder: 'Name, email or reference' },
    { name: 'status', label: 'Status', kind: 'select', allLabel: 'All statuses', options: STATUSES },
  ] });
  const filtered = isFiltered(q, ['search', 'status']), noun = ['registration', 'registrations'];

  const table = res.data.length ? dataTable({
    caption: 'Tenant registrations',
    columns: [
      { label: 'Reference', render: (r) => h('a', { href: `#/admin/registrations/${r.registration_id}` }, r.reference_no) },
      { label: 'Applicant', render: (r) => h('span', null, h('strong', null, r.full_name), h('div', { class: 'muted' }, r.email)) },
      { label: 'Phone', key: 'phone' },
      { label: 'Submitted', render: (r) => fmtDate(r.submitted_at) },
      { label: 'Status', render: (r) => statusBadge(r.status) },
    ], rows: res.data })
    : listEmpty({ filtered, total: res.total, path: '/admin/registrations', query: q, noun, title: 'No registrations yet', text: 'New tenant registrations will appear here.' });
  return h('div', null,
    pageHeader({ title: 'Tenant registrations', description: 'Review people who registered as tenants. Approving creates their account and tenant profile.' }),
    res.pending ? alertBox('info', `${res.pending} registration${res.pending === 1 ? ' is' : 's are'} waiting for your review.`) : null,
    filters, resultsCount({ total: res.total, page, limit: res.limit, filtered, noun }),
    table, pager({ page, limit: res.limit, total: res.total, onPage: (n) => go('/admin/registrations' + qs({ ...q, page: n })) }));
}

// Same text as before P4; the dialog itself is the shared tempPasswordDialog (also used by Users).
function showTempPassword(email, password, onClose) {
  tempPasswordDialog({ title: 'Registration approved', password, onClose,
    message: `The tenant account was created. Give this temporary password to ${email}. They sign in with that email and must choose a new password at first sign-in.`,
    lostText: 'If it is lost, reset the password in Users.' });
}

async function renderDetail(ctx) {
  const { data: r } = await get(`/api/admin/registrations/${ctx.params.id}`);
  ctx.setTitle(`Registration ${r.reference_no}`);
  const pending = r.status === 'Pending Approval';
  const actions = [];
  if (pending) {
    actions.push(h('button', { type: 'button', class: 'btn btn-primary', onClick: () => approve(ctx, r) }, icon('check', { size: 18 }), 'Approve'));
    actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => correction(ctx, r) }, 'Request corrections'));
    actions.push(h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => reject(ctx, r) }, 'Reject'));
  }
  return h('div', null,
    pageHeader({ title: r.full_name, description: `Registration ${r.reference_no}`, actions, status: statusBadge(r.status),
      back: { href: listHref('/admin/registrations'), label: 'Back to registrations' },
      breadcrumbs: [{ label: 'Registrations', href: listHref('/admin/registrations') }, { label: r.reference_no }] }),
    r.status === 'Needs Correction' ? alertBox('info', 'Waiting for the applicant to correct and resubmit. They can do this from the public status page.') : null,
    r.status === 'Approved' ? alertBox('success', 'This registration was approved and the tenant account exists. Manage it in Users.') : null,
    h('div', { class: 'card' }, h('dl', { class: 'kv' },
      h('div', null, h('dt', null, 'Email'), h('dd', null, r.email)),
      h('div', null, h('dt', null, 'Phone'), h('dd', null, r.phone)),
      h('div', null, h('dt', null, 'Date of birth'), h('dd', null, fmtDate(r.birth_date))),
      h('div', null, h('dt', null, 'Previous address'), h('dd', null, r.address_prev || '—')),
      h('div', null, h('dt', null, 'Emergency contact'), h('dd', null, r.emergency_contact_name ? `${r.emergency_contact_name}${r.emergency_contact_phone ? ' · ' + r.emergency_contact_phone : ''}` : '—')),
      h('div', null, h('dt', null, 'Submitted'), h('dd', null, fmtDateTime(r.submitted_at))),
      r.reviewed_at ? h('div', null, h('dt', null, 'Last reviewed'), h('dd', null, `${fmtDateTime(r.reviewed_at)}${r.reviewed_by_name ? ' by ' + r.reviewed_by_name : ''}`)) : null),
      textBlock('Review notes', r.review_notes)));
}

function approve(ctx, r) {
  let result = null;
  const dlg = formDialog({
    title: 'Approve this registration?', submitLabel: 'Approve and create account',
    intro: `This creates a tenant account for ${r.email} and their tenant profile. A temporary password is shown once. Approval does not assign a unit; they apply for one after signing in.`,
    fields: [{ name: 'notes', label: 'Notes (optional)', type: 'textarea', maxlength: 1000 }],
    onSubmit: async (v) => { const x = await post(`/api/admin/registrations/${r.registration_id}/approve`, { notes: v.notes }); result = { email: x.data.email, password: x.temporaryPassword }; },
  });
  dlg.addEventListener('close', () => { if (result) showTempPassword(result.email, result.password, () => ctx.reload()); });
}
function correction(ctx, r) {
  formDialog({ title: 'Request corrections', submitLabel: 'Send request',
    intro: 'The applicant sees your message on the public status page, can correct their details and resubmit.',
    fields: [{ name: 'notes', label: 'What should be corrected?', type: 'textarea', required: true, maxlength: 1000 }],
    onSubmit: async (v) => { await post(`/api/admin/registrations/${r.registration_id}/request-correction`, v); toast('Correction request recorded.'); ctx.reload(); } });
}
function reject(ctx, r) {
  formDialog({ title: 'Reject this registration?', submitLabel: 'Reject registration', danger: true,
    intro: 'A rejected registration is final and is kept on record. The applicant sees your reason and may submit a new registration.',
    fields: [{ name: 'notes', label: 'Reason', type: 'textarea', required: true, maxlength: 1000 }],
    onSubmit: async (v) => { await post(`/api/admin/registrations/${r.registration_id}/reject`, v); toast('Registration rejected.'); ctx.reload(); } });
}

export const routes = [
  { path: '/admin/registrations', title: 'Registrations', roles: ADMIN, nav: { label: 'Registrations', icon: 'clipboard', group: 'admin' }, render: renderList },
  { path: '/admin/registrations/:id', title: 'Registration', roles: ADMIN, render: renderDetail },
];
