const { client, check, summary, takeTempPassword } = require('./helpers');

(async () => {
  const admin = client(), manager = client(), tenant1 = client(), owner = client(), acctOther = client(), leasing = client(), maint = client();
  await Promise.all([
    admin.login('admin@demo.test'), manager.login('manager@demo.test'), tenant1.login('tenant1@demo.test'), owner.login('owner@demo.test'),
    acctOther.login('accountant@demo.test'), leasing.login('leasing@demo.test'), maint.login('maint@demo.test'),
  ]);
  const uniq = Date.now() % 1000000;
  const email = `qa.${uniq}@demo.test`;
  const adminId = (await admin.call('GET', '/api/auth/me')).data.user.id;

  console.log('Account provisioning');
  let r = await manager.call('GET', '/api/admin/users');
  check('manager cannot list users (403)', r.status === 403, r.status);
  r = await tenant1.call('POST', '/api/admin/users', { email, full_name: 'Hack', role: 'Administrator' });
  check('tenant cannot create an administrator (403)', r.status === 403, r.status);
  r = await admin.call('GET', '/api/admin/users?limit=50');
  check('admin lists users without password hashes', r.status === 200 && r.data.total >= 9 && !JSON.stringify(r.data).includes('password_hash'), r.status);
  r = await admin.call('POST', '/api/admin/users', { email: 'not-an-email', full_name: 'X', role: 'Tenant' });
  check('invalid email rejected (400)', r.status === 400, r.status);
  r = await admin.call('POST', '/api/admin/users', { email, full_name: 'QA User', role: 'Superuser' });
  check('unknown role rejected (400)', r.status === 400, r.status);
  r = await admin.call('POST', '/api/admin/users', { email, full_name: 'QA User', role: 'Tenant' });
  check('admin creates user (201), email sent', r.status === 201 && r.data.emailSent === true, r.status + JSON.stringify(r.data));
  check('the API answer does not contain the temporary password', !('temporaryPassword' in (r.data || {})), JSON.stringify(r.data));
  const uid = r.data.data && r.data.data.user_id, temp1 = takeTempPassword(email);
  check('the temporary password arrived by email (16+ characters)', typeof temp1 === 'string' && temp1.length >= 16);
  r = await admin.call('POST', '/api/admin/users', { email, full_name: 'Dup', role: 'Tenant' });
  check('duplicate email rejected (409)', r.status === 409, r.status);

  console.log('First login and password change');
  const nu = client();
  const first = await nu.login(email, temp1);
  check('new user must change password at first login', first.mustChangePassword === true, JSON.stringify(first));
  r = await nu.call('POST', '/api/auth/change-password', { currentPassword: temp1, newPassword: 'short' });
  check('weak new password rejected (400)', r.status === 400, r.status);
  const pw2 = 'QaChanged#' + uniq + 'x';
  r = await nu.call('POST', '/api/auth/change-password', { currentPassword: temp1, newPassword: pw2 });
  check('password changed (200)', r.status === 200, r.status + JSON.stringify(r.data));

  console.log('Roles, deactivation and sessions');
  r = await nu.call('PUT', `/api/admin/users/${uid}`, { full_name: 'Self Promote', role: 'Administrator' });
  check('user cannot promote themselves (403)', r.status === 403, r.status);
  r = await admin.call('PUT', `/api/admin/users/${adminId}`, { full_name: 'Alex Admin', role: 'Tenant' });
  check('admin cannot change own role (409)', r.status === 409, r.status);
  r = await admin.call('POST', `/api/admin/users/${adminId}/deactivate`);
  check('admin cannot deactivate self (409)', r.status === 409, r.status);
  r = await admin.call('PUT', `/api/admin/users/${uid}`, { full_name: 'QA User', role: 'Accountant' });
  check('admin changes role (200)', r.status === 200, r.status + JSON.stringify(r.data));
  r = await nu.call('GET', '/api/auth/me');
  check("role change ends the user's old session (401)", r.status === 401, r.status);
  const nu2 = client();
  const again = await nu2.login(email, pw2);
  check('user logs in with new role', again.user.role === 'Accountant', JSON.stringify(again));
  r = await admin.call('POST', `/api/admin/users/${uid}/deactivate`);
  check('admin deactivates user (200)', r.status === 200, r.status);
  r = await nu2.call('GET', '/api/auth/me');
  check('deactivation ends open sessions (401)', r.status === 401, r.status);
  r = await client().attempt(email, pw2);
  check('deactivated user cannot log in (401)', r.status === 401, r.status);
  r = await admin.call('POST', `/api/admin/users/${uid}/activate`);
  check('admin reactivates user (200)', r.status === 200, r.status);
  // Full sign-in (password + MFA code when MFA is on), so this works with MFA_REQUIRED true or false.
  const signIn = async (pw) => { try { return await client().login(email, pw); } catch (e) { return { error: e.message }; } };
  r = await signIn(pw2);
  check('reactivated user can log in', !!(r.user && r.user.email === email), JSON.stringify(r));
  r = await admin.call('POST', `/api/admin/users/${uid}/reset-password`);
  check('admin resets password (200), email sent, no password in the answer', r.status === 200 && r.data.emailSent === true && !('temporaryPassword' in r.data), r.status);
  const temp2 = takeTempPassword(email);
  check('the new temporary password arrived by email and differs from the first', typeof temp2 === 'string' && temp2.length >= 16 && temp2 !== temp1);
  r = await client().attempt(email, pw2);
  check('old password stops working (401)', r.status === 401, r.status);
  r = await signIn(temp2);
  check('temporary password works and forces change', !!r.user && r.mustChangePassword === true, JSON.stringify(r));
  r = await admin.call('POST', `/api/admin/users/${uid}/unlock`);
  check('admin unlocks account (200)', r.status === 200, r.status);

  console.log('Property staff assignments');
  r = await admin.call('POST', '/api/admin/property-staff', { user_id: uid, property_id: 1 });
  check('assign accountant to property (201)', r.status === 201, r.status + JSON.stringify(r.data));
  r = await admin.call('GET', '/api/admin/property-staff?propertyId=1');
  check('assignment listed', r.status === 200 && r.data.data.some((x) => Number(x.user_id) === Number(uid)), r.status);
  const acc = client(); await acc.login(email, temp2);
  // Phase 5 (M-2): enforcement is on unless ENFORCE_PASSWORD_CHANGE=false, so the temporary password only opens Account.
  r = await acc.call('GET', '/api/properties');
  check('temporary password: ordinary API routes are refused until it is changed (403 PASSWORD_CHANGE_REQUIRED)', r.status === 403 && r.data && r.data.code === 'PASSWORD_CHANGE_REQUIRED', r.status + JSON.stringify(r.data));
  r = await acc.call('GET', '/api/auth/me');
  check('temporary password: /api/auth/me still answers and says a change is needed', r.status === 200 && r.data.mustChangePassword === true, r.status);
  r = await acc.call('POST', '/api/auth/change-password', { currentPassword: temp2, newPassword: 'QaChanged#' + uniq + 'y' });
  check('temporary password replaced (200)', r.status === 200, r.status + JSON.stringify(r.data));
  r = await acc.call('GET', '/api/properties');
  check('assigned accountant now sees the property', r.status === 200 && r.data.total >= 1, r.status);
  r = await admin.call('POST', '/api/admin/property-staff', { user_id: adminId, property_id: 1 });
  check('administrators cannot be assigned to properties (400)', r.status === 400, r.status);
  r = await manager.call('POST', '/api/admin/property-staff', { user_id: uid, property_id: 1 });
  check('manager cannot change assignments (403)', r.status === 403, r.status);
  r = await admin.call('DELETE', '/api/admin/property-staff', { user_id: uid, property_id: 1 });
  check('admin removes assignment (200)', r.status === 200, r.status);
  r = await acc.call('GET', '/api/properties');
  check('removed accountant loses access immediately', r.status === 200 && r.data.total === 0, r.status);
  await admin.call('POST', `/api/admin/users/${uid}/deactivate`);

  console.log('Confidential data stays closed to the administrator');
  for (const p of ['/api/leases', '/api/payments', '/api/rent-bills', '/api/tenants', '/api/applications']) {
    r = await admin.call('GET', p);
    check(`admin cannot open ${p} (403)`, r.status === 403, r.status);
  }

  console.log('Settings and audit log');
  r = await admin.call('PUT', '/api/admin/settings', { lease_expiry_warning_days: 0 });
  check('invalid setting rejected (400)', r.status === 400, r.status);
  r = await admin.call('PUT', '/api/admin/settings', { lease_expiry_warning_days: 90 });
  check('admin changes warning period (200)', r.status === 200, r.status);
  await admin.call('PUT', '/api/admin/settings', { lease_expiry_warning_days: 60 });
  r = await manager.call('GET', '/api/admin/audit-logs');
  check('manager cannot read audit log (403)', r.status === 403, r.status);
  r = await admin.call('GET', '/api/admin/audit-logs?action=USER_CREATED&limit=5');
  check('admin reads audit log', r.status === 200 && r.data.data.length >= 1 && r.data.data[0].action === 'USER_CREATED', r.status);
  const dump = JSON.stringify((await admin.call('GET', '/api/admin/audit-logs?limit=50')).data);
  check('audit log never contains the temporary passwords', !dump.includes(temp1) && !dump.includes(temp2));
  r = await admin.call('GET', '/api/admin/audit-logs?outcome=DENIED&limit=5');
  check('denied attempts are recorded', r.status === 200 && r.data.total >= 1, r.status);

  console.log('Dashboards');
  r = await client().call('GET', '/api/dashboard');
  check('anonymous cannot open dashboard (401)', r.status === 401, r.status);
  r = await admin.call('GET', '/api/dashboard');
  check('admin dashboard: users and security, no business data', r.status === 200 && r.data.users && r.data.security_last_24h && !r.data.units && !r.data.collections, JSON.stringify(r.data).slice(0, 200));
  r = await manager.call('GET', '/api/dashboard');
  const u = r.data.units;
  check('manager dashboard: unit counts add up', r.status === 200 && u && u.vacant + u.occupied + u.reserved + u.under_maintenance === u.total && u.total >= 4, JSON.stringify(u));
  check('manager dashboard has leases, maintenance, overdue', r.data.leases && r.data.maintenance && r.data.overdue_rent !== undefined);
  r = await leasing.call('GET', '/api/dashboard');
  check('leasing dashboard: applications and leases only', r.status === 200 && r.data.applications && r.data.leases && !r.data.maintenance && !r.data.overdue_rent, JSON.stringify(r.data).slice(0, 200));
  r = await owner.call('GET', '/api/dashboard');
  check('owner dashboard: occupancy and collections, no tenant detail', r.status === 200 && r.data.units && Array.isArray(r.data.collections) && r.data.collections.length === 6, r.status);
  r = await acctOther.call('GET', '/api/dashboard');
  check('unassigned accountant sees zero figures', r.status === 200 && Number(r.data.outstanding_total) === 0 && r.data.overdue_rent.count === 0, JSON.stringify(r.data).slice(0, 200));
  r = await tenant1.call('GET', '/api/dashboard');
  check('tenant dashboard: own rent, utilities, requests', r.status === 200 && r.data.rent && r.data.utilities && r.data.open_maintenance_requests !== undefined && !r.data.units, JSON.stringify(r.data).slice(0, 200));
  r = await maint.call('GET', '/api/dashboard');
  check('maintenance dashboard: assigned jobs only', r.status === 200 && r.data.assigned_jobs && !r.data.units && !r.data.rent, JSON.stringify(r.data).slice(0, 200));
  summary();
})().catch((e) => { console.error('Test run crashed:', e.message); process.exit(1); });
