import { get, getAll, post, put, del, qs } from '../api.js';
import { h, pageHeader, dataTable, pager, statusBadge, emptyState, confirmDialog, formDialog, openDialog, toast, fmtDate, fmtDateTime, alertBox, buildForm, section,
  opts, stripSpaces, closeDialog, tempPasswordDialog, actionButton, runAction, filterBar, isFiltered, resultsCount, listEmpty } from '../ui.js';
import { icon } from '../icons.js';
import { go } from '../router.js';
import { addPropertyDialog } from './properties.js';
import { ApiError } from '../api.js';

const ADMIN = ['Administrator'];
const ROLE_NAMES = ['Administrator', 'Property Owner', 'Property Manager', 'Tenant', 'Maintenance Staff', 'Leasing Officer', 'Accountant'];
const STAFF_ROLES = ['Property Manager', 'Leasing Officer', 'Accountant'];
const isLocked = (u) => u.locked_until && new Date(u.locked_until) > new Date();
const isMfaLocked = (u) => u.mfa_locked_until && new Date(u.mfa_locked_until) > new Date();   // locked by too many wrong authenticator codes
// Same text as before P4; the dialog itself is the shared tempPasswordDialog (also used by Registrations).
function showTempPassword(title, email, password) {
  tempPasswordDialog({ title, password, message: `Give this temporary password to ${email}. They must choose a new one when they first sign in.`,
    lostText: 'If it is lost, reset the password.' });
}

// ======================= users =======================
async function renderUsers(ctx) {
  const q = ctx.query, page = Math.max(1, parseInt(q.page, 10) || 1);
  const res = await get('/api/admin/users' + qs({ search: q.search, role: q.role, active: q.active, page, limit: 10 }));
  const filters = filterBar({ label: 'Filter users', path: '/admin/users', query: q, fields: [
    { name: 'search', label: 'Search', kind: 'search', placeholder: 'Name or email' },
    { name: 'role', label: 'Role', kind: 'select', allLabel: 'All roles', options: ROLE_NAMES },
    { name: 'active', label: 'Account status', kind: 'select', allLabel: 'All', options: [{ value: 'true', label: 'Active' }, { value: 'false', label: 'Inactive' }] },
  ] });
  const filtered = isFiltered(q, ['search', 'role', 'active']), noun = ['user', 'users'];

  const table = res.data.length ? dataTable({
    caption: 'User accounts',
    columns: [
      { label: 'Name', render: (u) => h('span', null, h('strong', null, u.full_name), String(u.user_id) === String(ctx.user.id) ? ' (you)' : '', h('div', { class: 'muted' }, u.email)) },
      { label: 'Role', key: 'role' },
      { label: 'Status', render: (u) => h('span', { class: 'badge-group' }, u.is_active ? statusBadge('Active') : statusBadge('Inactive'), isLocked(u) ? statusBadge('Locked') : null,
        u.must_change_password ? h('span', { class: 'badge badge-warn' }, 'Temporary password') : null,
        isMfaLocked(u) ? h('span', { class: 'badge badge-danger' }, icon('alert', { size: 14 }), 'MFA locked') : null,
        u.mfa_enabled ? h('span', { class: 'badge badge-success' }, icon('checkCircle', { size: 14 }), 'MFA on') : h('span', { class: 'badge badge-warn' }, icon('alert', { size: 14 }), 'MFA off')) },
      { label: 'Created', render: (u) => fmtDate(u.created_at) },
      { label: 'Actions', actions: true, align: 'end', render: (u) => userActions(ctx, u) },
    ], rows: res.data })
    : listEmpty({ filtered, total: res.total, path: '/admin/users', query: q, noun, title: 'No users yet', text: 'Create the first account with "Create user".' });
  return h('div', null,
    pageHeader({ title: 'Users', description: 'Create accounts, change roles and manage access. Tenants can also register themselves; you approve them under Registrations.',
      actions: [h('button', { type: 'button', class: 'btn btn-primary', onClick: () => createUser(ctx) }, icon('plus', { size: 18 }), 'Create user')] }),
    filters, resultsCount({ total: res.total, page, limit: res.limit, filtered, noun }),
    table, pager({ page, limit: res.limit, total: res.total, onPage: (n) => go('/admin/users' + qs({ ...q, page: n })) }));
}

function userActions(ctx, u) {
  const self = String(u.user_id) === String(ctx.user.id);
  // Buttons that only open a form are plain; buttons that send a request ignore a second click while it runs.
  const btn = (label, onClick) => h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': `${label} ${u.full_name}`, onClick }, label);
  const busyBtn = (label, onClick) => actionButton({ label, kind: 'ghost', size: 'sm', ariaLabel: `${label} ${u.full_name}`, onClick });
  const act = (fn, msg) => runAction(fn, msg, ctx.reload);
  return h('div', { class: 'cell-actions' },
    btn('Edit', () => editUser(ctx, u, self)),
    isLocked(u) || isMfaLocked(u) ? busyBtn('Unlock', () => act(() => post(`/api/admin/users/${u.user_id}/unlock`), 'Account unlocked.')) : null,
    busyBtn('Reset password', async () => {
      if (!(await confirmDialog({ title: `Reset password for ${u.full_name}?`, message: 'They are signed out everywhere and must use the new temporary password.', confirmLabel: 'Reset password', danger: true }))) return;
      try { const r = await post(`/api/admin/users/${u.user_id}/reset-password`); showTempPassword('Temporary password', u.email, r.temporaryPassword); ctx.reload(); } catch (e) { toast(e.message, 'error'); }
    }),
    u.mfa_enabled && !self ? btn('Reset MFA', () => resetMfa(ctx, u)) : null,
    self ? null : u.is_active
      ? busyBtn('Deactivate', async () => { if (await confirmDialog({ title: `Deactivate ${u.full_name}?`, message: 'They are signed out immediately and cannot sign in until the account is reactivated. Their records are kept.', confirmLabel: 'Deactivate account', danger: true })) await act(() => post(`/api/admin/users/${u.user_id}/deactivate`), 'Account deactivated.'); })
      : busyBtn('Activate', () => act(() => post(`/api/admin/users/${u.user_id}/activate`), 'Account activated.')));
}

// Lost authenticator AND lost recovery codes: the administrator removes the person's MFA after checking who they are.
// The server makes the administrator prove themselves again (password + a current code from their OWN authenticator).
function resetMfa(ctx, u) {
  formDialog({
    title: `Reset two-factor authentication for ${u.full_name}?`, submitLabel: 'Reset two-factor authentication', danger: true,
    intro: 'First make sure this really is the account owner, for example in person or on a call that you start yourself. Their authenticator and recovery codes are removed and they are signed out everywhere. They will need to set up two-factor authentication again. The reset is written to the audit log and the person is told about it.',
    fields: [
      { name: 'password', label: 'Your own password', type: 'password', required: true, autocomplete: 'current-password' },
      { name: 'code', label: 'Current code from your own authenticator app', required: true, maxlength: 7, autocomplete: 'one-time-code', hint: 'If it is refused straight after another action, wait for the code to change and try again.' },
    ],
    onSubmit: async (v) => { await post(`/api/admin/users/${u.user_id}/mfa-reset`, { password: v.password, code: stripSpaces(v.code) }); toast(`Two-factor authentication was reset for ${u.full_name}.`); ctx.reload(); },
  });
}

function createUser(ctx) {
  formDialog({
    title: 'Create user', submitLabel: 'Create account',
    intro: 'A temporary password is generated and shown once. The person must change it at first sign-in.',
    fields: [
      { name: 'full_name', label: 'Full name', required: true, maxlength: 150, autocomplete: 'off' },
      { name: 'email', label: 'Email address', type: 'email', required: true, maxlength: 255 },
      { name: 'phone', label: 'Phone', type: 'tel', maxlength: 30, hint: 'Optional' },
      { name: 'role', label: 'Role', type: 'select', required: true, options: opts(ROLE_NAMES), hint: 'Choose the least access the person needs.' },
    ],
    initial: { role: 'Tenant' },
    onSubmit: async (v) => { const r = await post('/api/admin/users', v); showTempPassword('Account created', r.data.email, r.temporaryPassword); ctx.reload(); },
  });
}
function editUser(ctx, u, self) {
  formDialog({
    title: `Edit ${u.full_name}`,
    intro: self ? 'You cannot change your own role.' : 'Changing a role signs the person out immediately, so the new access applies at once.',
    fields: [
      { name: 'full_name', label: 'Full name', required: true, maxlength: 150 },
      { name: 'phone', label: 'Phone', type: 'tel', maxlength: 30, hint: 'Optional' },
      ...(self ? [] : [{ name: 'role', label: 'Role', type: 'select', required: true, options: opts(ROLE_NAMES) }]),
    ],
    initial: u,
    onSubmit: async (v) => { await put(`/api/admin/users/${u.user_id}`, { full_name: v.full_name, phone: v.phone, role: self ? u.role : v.role }); toast('User updated.'); ctx.reload(); },
  });
}

// ======================= property access =======================
// Owners and staff of every active property, and what is missing. Property and staff names only: the Administrator
// never sees tenants, applications, leases, bills or payments here.
const names = (list) => (list.length ? list.map((x) => x.full_name).join(', ') : h('span', { class: 'muted' }, 'None'));
const readyBadge = (p) => (p.issues.length
  ? h('span', { class: 'badge badge-warn' }, icon('alert', { size: 14 }), 'Needs attention')
  : h('span', { class: 'badge badge-success' }, icon('checkCircle', { size: 14 }), 'Ready'));

async function renderStaff(ctx) {
  const q = ctx.query;
  const [access, res] = await Promise.all([get('/api/admin/property-access'), get('/api/admin/property-staff' + qs({ propertyId: q.propertyId }))]);
  const props = access.data;
  const attention = props.filter((p) => p.issues.length);

  const summary = props.length ? dataTable({
    caption: 'Owner, staff and readiness of each active property',
    columns: [
      { label: 'Property', render: (p) => h('span', null, h('a', { href: `#/properties/${p.property_id}` }, h('strong', null, p.name)), h('div', { class: 'muted' }, p.city)) },
      { label: 'Owner', render: (p) => (p.owner_user_id ? h('span', null, p.owner_name, p.owner_valid ? null : h('div', { class: 'muted' }, 'Inactive account')) : h('span', { class: 'muted' }, 'No owner')) },
      { label: 'Managers', render: (p) => names(p.managers) },
      { label: 'Leasing officers', render: (p) => names(p.leasing_officers) },
      { label: 'Accountants', render: (p) => names(p.accountants) },
      { label: 'Status', render: (p) => h('div', null, readyBadge(p), p.issues.length ? h('ul', { class: 'muted issue-list' }, p.issues.map((i) => h('li', null, i))) : null,
          h('div', { class: 'muted mt-1' }, p.open_for_applications ? 'Open for applications' : 'Not open for applications')) },
      { label: 'Actions', actions: true, align: 'end', render: (p) => h('div', { class: 'cell-actions' },
        actionButton({ label: 'Set owner', kind: 'ghost', size: 'sm', ariaLabel: `Set the owner of ${p.name}`, onClick: () => setOwner(ctx, p) }),
        actionButton({ label: 'Assign staff', kind: 'ghost', size: 'sm', ariaLabel: `Assign staff to ${p.name}`, onClick: () => assignStaff(ctx, props, p.property_id) })) },
    ], rows: props })
    : emptyState({ title: 'No properties yet', text: 'Use "Add property" to add the first one.' });

  // The filter sits below the Properties table, so Apply / Reset bring the user back to it (not to the top of the page).
  const filters = filterBar({ label: 'Filter assignments', path: '/admin/staff', query: q, stayOnApply: true, fields: [
    { name: 'propertyId', label: 'Property', kind: 'select', allLabel: 'All properties', options: props.map((p) => ({ value: String(p.property_id), label: p.name })) },
  ] });
  const filtered = isFiltered(q, ['propertyId']), noun = ['assignment', 'assignments'], count = res.data.length;
  const table = count ? dataTable({
    caption: 'Staff assigned to properties',
    columns: [
      { label: 'Property', key: 'property' }, { label: 'Person', render: (a) => h('span', null, h('strong', null, a.full_name), h('div', { class: 'muted' }, a.email)) },
      { label: 'Role', key: 'role' }, { label: 'Assigned', render: (a) => fmtDate(a.assigned_at) },
      { label: 'Actions', actions: true, align: 'end', render: (a) => actionButton({ label: 'Remove', kind: 'ghost', size: 'sm', ariaLabel: `Remove ${a.full_name} from ${a.property}`, onClick: () => removeAssignment(ctx, a, props) }) },
    ], rows: res.data })
    : listEmpty({ filtered, path: '/admin/staff', query: q, noun, stayLabel: 'Filter assignments', title: 'No staff assigned', text: 'Managers, leasing officers and accountants only see the properties they are assigned to.' });

  return h('div', null,
    pageHeader({ title: 'Property access', description: 'Who owns and who works on each property. Owners and staff only see the properties listed for them here.',
      actions: [
        actionButton({ label: 'Add property', icon: 'plus', kind: 'primary', onClick: () => addPropertyDialog(() => ctx.reload()) }),
        actionButton({ label: 'Assign staff', icon: 'plus', onClick: () => assignStaff(ctx, props) })] }),
    attention.length
      ? alertBox('warn', h('strong', null, `${attention.length} ${attention.length === 1 ? 'property needs' : 'properties need'} attention. `), 'Tenants can apply for units only in properties with at least one active manager.')
      : (props.length ? alertBox('success', 'Every active property has an owner, a manager, a leasing officer and an accountant.') : null),
    section('Properties', summary),
    // The assignments list is not paged: the API returns all of them, so the count is the full list.
    section('Staff assignments', filters, resultsCount({ total: count, page: 1, limit: count || 1, filtered, noun }), table));
}

async function setOwner(ctx, p) {
  let owners;
  try { owners = (await getAll('/api/admin/users' + qs({ role: 'Property Owner', active: 'true' }))).data; } catch (e) { toast(e.message, 'error'); return; }
  formDialog({
    title: `Owner of ${p.name}`, submitLabel: 'Save owner',
    intro: 'The owner sees this property, its buildings and units, and the lease summaries and collections for it. Only the Administrator can change the owner.',
    fields: [{ name: 'owner_user_id', label: 'Owner', type: 'select', options: [{ value: '', label: 'No owner' }, ...owners.map((u) => ({ value: u.user_id, label: `${u.full_name} (${u.email})` }))],
      hint: owners.length ? 'Only active Property Owner accounts are listed.' : 'There are no active Property Owner accounts. Create one in Users first.' }],
    initial: { owner_user_id: p.owner_user_id && p.owner_valid ? String(p.owner_user_id) : '' },
    onSubmit: async (v) => {
      const r = await put(`/api/admin/properties/${p.property_id}/owner`, { owner_user_id: v.owner_user_id || null });
      toast(r.changed ? 'Owner saved.' : 'The owner was already set to that.'); ctx.reload();
    },
  });
}

async function assignStaff(ctx, properties, propertyId) {
  if (!properties.length) { toast('There are no properties yet.', 'error'); return; }
  let people;
  try { people = (await Promise.all(STAFF_ROLES.map((r) => getAll('/api/admin/users' + qs({ role: r, active: 'true' }))))).flatMap((r) => r.data); } catch (e) { toast(e.message, 'error'); return; }
  if (!people.length) { toast('There are no managers, leasing officers or accountants to assign. Create some first.', 'error'); return; }
  formDialog({
    title: 'Assign staff to a property', submitLabel: 'Assign',
    fields: [
      { name: 'property_id', label: 'Property', type: 'select', required: true, placeholder: 'Choose a property', options: properties.map((p) => ({ value: p.property_id, label: p.name })) },
      { name: 'user_id', label: 'Person', type: 'select', required: true, placeholder: 'Choose a person', options: people.map((u) => ({ value: u.user_id, label: `${u.full_name} (${u.role})` })) },
    ],
    initial: propertyId ? { property_id: String(propertyId) } : undefined,
    onSubmit: async (v) => { await post('/api/admin/property-staff', v); toast('Staff assigned.'); ctx.reload(); },
  });
}

async function removeAssignment(ctx, a, props) {
  const p = props.find((x) => String(x.property_id) === String(a.property_id));
  const lastManager = a.role === 'Property Manager' && p && p.managers.length === 1 && String(p.managers[0].user_id) === String(a.user_id);
  const message = `${a.full_name} will immediately lose access to ${a.property}.` + (lastManager
    ? ' This is the last active manager: tenants will no longer see its vacant units or be able to apply until another manager is assigned. Existing applications are not changed.'
    : '');
  if (!(await confirmDialog({ title: 'Remove this assignment?', message, confirmLabel: 'Remove assignment', danger: true }))) return;
  await runAction(() => del('/api/admin/property-staff', { user_id: a.user_id, property_id: a.property_id }), 'Assignment removed.', ctx.reload);
}

// ======================= audit log =======================
async function renderAudit(ctx) {
  const q = ctx.query, page = Math.max(1, parseInt(q.page, 10) || 1);
  const res = await get('/api/admin/audit-logs' + qs({ action: q.action, outcome: q.outcome, from: q.from, to: q.to, page, limit: 20 }));
  const filters = filterBar({ label: 'Filter the audit log', path: '/admin/audit', query: q, fields: [
    { name: 'action', label: 'Action', kind: 'search', placeholder: 'For example LOGIN_FAILED' },
    { name: 'outcome', label: 'Outcome', kind: 'select', allLabel: 'All outcomes', options: ['SUCCESS', 'FAILURE', 'DENIED'] },
    { name: 'from', label: 'From', kind: 'date' }, { name: 'to', label: 'To', kind: 'date' },
  ] });
  const filtered = isFiltered(q, ['action', 'outcome', 'from', 'to']), noun = ['event', 'events'];
  const table = res.data.length ? dataTable({
    caption: 'Audit log',
    columns: [
      { label: 'When', render: (r) => fmtDateTime(r.occurred_at) }, { label: 'Who', render: (r) => r.actor_name || 'System or not signed in' }, { label: 'Action', key: 'action' },
      { label: 'Record', render: (r) => (r.entity_type ? `${r.entity_type}${r.entity_id ? ' #' + r.entity_id : ''}` : null) },
      { label: 'Outcome', render: (r) => statusBadge(r.outcome) }, { label: 'IP address', key: 'ip_address' },
      { label: 'Details', actions: true, align: 'end', render: (r) => (r.details ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': `Details of ${r.action} at ${fmtDateTime(r.occurred_at)}`,
        onClick: () => openDialog({ title: r.action, content: h('pre', { class: 'json' }, JSON.stringify(r.details, null, 2)), actions: [h('button', { type: 'button', class: 'btn btn-secondary', onClick: closeDialog }, 'Close')] }) }, 'View') : null) },
    ], rows: res.data })
    : listEmpty({ filtered, total: res.total, path: '/admin/audit', query: q, noun, title: 'No events yet', text: 'Sign-ins, changes and denied requests are recorded here.' });
  return h('div', null,
    pageHeader({ title: 'Audit log', description: 'A permanent record of sign-ins, changes and denied requests. It cannot be edited or deleted.' }),
    filters, resultsCount({ total: res.total, page, limit: res.limit, filtered, noun }),
    table, pager({ page, limit: res.limit, total: res.total, onPage: (n) => go('/admin/audit' + qs({ ...q, page: n })) }));
}

// ======================= settings =======================
async function renderSettings(ctx) {
  const cur = (await get('/api/admin/settings')).data.find((s) => s.key === 'lease_expiry_warning_days');
  const form = buildForm([{ name: 'lease_expiry_warning_days', label: 'Lease expiry warning (days)', type: 'number', required: true, min: 1, max: 365,
    hint: 'A lease counts as "expiring soon" this many days before it ends. This drives the dashboards, the Expiring filter and the automatic reminders.' }],
  { lease_expiry_warning_days: cur ? cur.value : 60 });
  const btn = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Save settings');
  form.el.append(btn);
  form.el.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!form.validate()) return;
    btn.disabled = true; btn.setAttribute('aria-busy', 'true');
    try { await put('/api/admin/settings', form.values()); toast('Settings saved.'); }
    catch (err) { form.showErrors(err instanceof ApiError && err.details && err.details.length ? err.details : [err.message || 'Something went wrong. Please try again.']); }
    finally { btn.disabled = false; btn.removeAttribute('aria-busy'); }
  });
  ctx.setTitle('Settings');
  return h('div', null, pageHeader({ title: 'Settings', description: 'System-wide settings. Each change is written to the audit log.' }), h('div', { class: 'card max-w-form' }, form.el));
}

export const routes = [
  { path: '/admin/users', title: 'Users', roles: ADMIN, nav: { label: 'Users', icon: 'users', group: 'admin' }, render: renderUsers },
  { path: '/admin/staff', title: 'Property access', roles: ADMIN, nav: { label: 'Property access', icon: 'building', group: 'admin' }, render: renderStaff },
  { path: '/admin/audit', title: 'Audit log', roles: ADMIN, nav: { label: 'Audit log', icon: 'shield', group: 'admin' }, render: renderAudit },
  { path: '/admin/settings', title: 'Settings', roles: ADMIN, nav: { label: 'Settings', icon: 'settings', group: 'admin' }, render: renderSettings },
];
