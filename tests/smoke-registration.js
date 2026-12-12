const { client, check, summary, iso, takeTempPassword } = require('./helpers');

(async () => {
  const admin = client(), manager = client(), tenant1 = client();
  await Promise.all([admin.login('admin@demo.test'), manager.login('manager@demo.test'), tenant1.login('tenant1@demo.test')]);
  const pub = client(); await pub.initCsrf();
  const uniq = Date.now() % 1000000;
  const emailA = `reg.${uniq}.a@demo.test`, emailB = `reg.${uniq}.b@demo.test`, emailC = `reg.${uniq}.c@demo.test`, emailD = `reg.${uniq}.d@demo.test`;
  const good = (email, extra = {}) => ({ email, full_name: 'Reg Test ' + uniq, phone: '+63 912 345 6789', birth_date: '1995-04-12',
    address_prev: '1 Old Street', emergency_contact_name: 'Contact Person', emergency_contact_phone: '0917 000 0000', ...extra });
  const person = (extra = {}) => { const { email, ...p } = good('x@x.test', extra); return p; };

  console.log('Public submission');
  let r = await pub.call('POST', '/api/registrations', { email: 'nope' });
  check('missing and invalid fields rejected (400)', r.status === 400, r.status);
  r = await pub.call('POST', '/api/registrations', good(emailA, { birth_date: iso(5) }));
  check('future birth date rejected (400)', r.status === 400, r.status);
  r = await pub.call('POST', '/api/registrations', good('not-an-email'));
  check('invalid email rejected (400)', r.status === 400, r.status);
  r = await pub.call('POST', '/api/registrations', good(emailA, { phone: 'call me maybe' }));
  check('invalid phone rejected (400)', r.status === 400, r.status);
  r = await pub.call('POST', '/api/registrations', good(emailA, { role: 'Administrator' }));
  check('valid registration accepted (201), Pending Approval', r.status === 201 && r.data.data.status === 'Pending Approval' && /^REG-[A-HJKMNP-Z2-9]{8}$/.test(r.data.data.reference_no), r.status + JSON.stringify(r.data));
  const refA = r.data.data && r.data.data.reference_no;
  r = await client().call('POST', '/api/registrations', good(emailA + 'x'));
  check('a request without a CSRF token is refused (403)', r.status === 403, r.status);
  r = await pub.call('POST', '/api/registrations', good(emailA.toUpperCase()));
  check('duplicate open registration for the same email rejected (409)', r.status === 409, r.status);
  r = await pub.call('POST', '/api/registrations', good('tenant1@demo.test'));
  check('email of an existing account rejected (409)', r.status === 409, r.status);

  console.log('Minimum age (18)');
  r = await pub.call('GET', '/api/registrations/requirements');
  const latest = r.data.data && r.data.data.latest_birth_date;       // newest birth date that is already 18, by the SERVER date
  check('the server publishes the age rule', r.status === 200 && r.data.data.minimum_age === 18 && /^\d{4}-\d{2}-\d{2}$/.test(latest), JSON.stringify(r.data));
  const shift = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const closeReg = async (ref) => {
    const x = await admin.call('GET', `/api/admin/registrations?search=${ref}`);
    await admin.call('POST', `/api/admin/registrations/${x.data.data[0].registration_id}/reject`, { notes: 'Test cleanup' });
  };
  r = await pub.call('POST', '/api/registrations', good(emailC, { birth_date: shift(latest, 1) }));
  check('applicant who turns 18 tomorrow is rejected (400)', r.status === 400 && /18 years/.test(JSON.stringify(r.data)), r.status + JSON.stringify(r.data));
  r = await pub.call('POST', '/api/registrations', good(emailC, { birth_date: shift(latest, 3650) }));
  check('a 10-year-old applicant is rejected (400)', r.status === 400 && /18 years/.test(JSON.stringify(r.data)), r.status + JSON.stringify(r.data));
  r = await pub.call('POST', '/api/registrations', good(emailC, { birth_date: latest }));
  check('applicant who is exactly 18 today is accepted (201)', r.status === 201, r.status + JSON.stringify(r.data));
  if (r.status === 201) await closeReg(r.data.data.reference_no);
  r = await pub.call('POST', '/api/registrations', good(emailD, { birth_date: shift(latest, -1) }));
  check('applicant who turned 18 yesterday is accepted (201)', r.status === 201, r.status + JSON.stringify(r.data));
  if (r.status === 201) await closeReg(r.data.data.reference_no);

  console.log('Status check');
  r = await pub.call('POST', '/api/registrations/status', { reference_no: refA, email: emailA });
  check('reference + email shows Pending Approval', r.status === 200 && r.data.data.status === 'Pending Approval', r.status + JSON.stringify(r.data));
  check('status answer exposes no internal ids or notes', r.data.data && r.data.data.registration_id === undefined && r.data.data.review_notes === null);
  r = await pub.call('POST', '/api/registrations/status', { reference_no: refA.toLowerCase(), email: emailA.toUpperCase() });
  check('reference and email are not case sensitive', r.status === 200, r.status);
  r = await pub.call('POST', '/api/registrations/status', { reference_no: refA, email: 'someone.else@demo.test' });
  check('right reference but wrong email gives 404', r.status === 404, r.status);
  r = await pub.call('POST', '/api/registrations/status', { reference_no: 'REG-AAAAAAAA', email: emailA });
  check('wrong reference gives 404', r.status === 404, r.status);
  const stranger = client(); r = await stranger.attempt(emailA, 'Whatever#Pass12345');
  check('a pending registration cannot sign in (401)', r.status === 401, r.status);

  console.log('Administrator access');
  r = await client().call('GET', '/api/admin/registrations');
  check('anonymous cannot list registrations (401)', r.status === 401, r.status);
  r = await manager.call('GET', '/api/admin/registrations');
  check('manager cannot list registrations (403)', r.status === 403, r.status);
  r = await tenant1.call('GET', '/api/admin/registrations');
  check('tenant cannot list registrations (403)', r.status === 403, r.status);
  r = await manager.call('POST', '/api/admin/registrations/1/approve');
  check('manager cannot approve (403)', r.status === 403, r.status);
  r = await admin.call('GET', `/api/admin/registrations?search=${refA}`);
  check('administrator finds it by reference number', r.status === 200 && r.data.data.length === 1 && r.data.pending >= 1, r.status + JSON.stringify(r.data).slice(0, 200));
  const idA = r.data.data[0] && r.data.data[0].registration_id;
  r = await admin.call('GET', `/api/admin/registrations/${idA}`);
  check('administrator reads the details', r.status === 200 && r.data.data.email === emailA && r.data.data.full_name === 'Reg Test ' + uniq, r.status);
  r = await admin.call('GET', '/api/notices?limit=50');
  check('administrator was notified of the new registration', r.status === 200 && r.data.data.some((n) => /registration/i.test(n.title)), r.status);

  console.log('Correction and resubmission');
  r = await admin.call('POST', `/api/admin/registrations/${idA}/request-correction`, {});
  check('correction request without a reason rejected (400)', r.status === 400, r.status);
  r = await admin.call('POST', `/api/admin/registrations/${idA}/request-correction`, { notes: 'Please give a full previous address.' });
  check('administrator requests corrections (200)', r.status === 200, r.status);
  r = await pub.call('POST', '/api/registrations/status', { reference_no: refA, email: emailA });
  check('applicant sees Needs Correction, the notes and own details', r.status === 200 && r.data.data.status === 'Needs Correction' && /previous address/.test(r.data.data.review_notes) && r.data.data.full_name === 'Reg Test ' + uniq, JSON.stringify(r.data));
  r = await admin.call('POST', `/api/admin/registrations/${idA}/approve`, {});
  check('cannot approve while corrections are pending (409)', r.status === 409, r.status);
  r = await pub.call('POST', '/api/registrations/resubmit', { reference_no: refA, email: 'someone.else@demo.test', ...person() });
  check('resubmit with the wrong email gives 404', r.status === 404, r.status);
  r = await pub.call('POST', '/api/registrations/resubmit', { reference_no: refA, email: emailA, ...person({ address_prev: '1 Old Street, Demo City', birth_date: iso(9) }) });
  check('resubmit with invalid data rejected (400)', r.status === 400, r.status);
  r = await pub.call('POST', '/api/registrations/resubmit', { reference_no: refA, email: emailA, ...person({ birth_date: shift(latest, 1) }) });
  check('resubmit with a birth date under 18 rejected (400)', r.status === 400 && /18 years/.test(JSON.stringify(r.data)), r.status + JSON.stringify(r.data));
  r = await pub.call('POST', '/api/registrations/resubmit', { reference_no: refA, email: emailA, ...person({ address_prev: '1 Old Street, Demo City' }) });
  check('corrected registration resubmitted (200), back to Pending Approval', r.status === 200 && r.data.data.status === 'Pending Approval', r.status + JSON.stringify(r.data));
  r = await pub.call('POST', '/api/registrations/resubmit', { reference_no: refA, email: emailA, ...person() });
  check('cannot resubmit when no correction is requested (409)', r.status === 409, r.status);

  console.log('Approval');
  r = await admin.call('POST', `/api/admin/registrations/${idA}/approve`, { notes: 'Documents checked.' });
  check('administrator approves (200); the temporary password is emailed, not returned', r.status === 200 && r.data.emailSent === true && !('temporaryPassword' in r.data), r.status + JSON.stringify(r.data));
  const temp = takeTempPassword(r.data.data && r.data.data.email), newUserId = r.data.data && r.data.data.user_id;
  check('the applicant received the temporary password by email (16+ characters)', typeof temp === 'string' && temp.length >= 16);
  r = await admin.call('POST', `/api/admin/registrations/${idA}/approve`, {});
  check('cannot approve twice (409)', r.status === 409, r.status);
  r = await admin.call('POST', `/api/admin/registrations/${idA}/reject`, { notes: 'x' });
  check('an approved registration cannot be rejected (409)', r.status === 409, r.status);
  r = await pub.call('POST', '/api/registrations', good(emailA));
  check('an approved email cannot register again (409)', r.status === 409, r.status);
  r = await pub.call('POST', '/api/registrations/status', { reference_no: refA, email: emailA });
  check('status now shows Approved', r.status === 200 && r.data.data.status === 'Approved', JSON.stringify(r.data));
  const t = client(); const first = await t.login(emailA, temp);
  check('approved tenant signs in with the temporary password and must change it', first.user && first.user.role === 'Tenant' && first.mustChangePassword === true, JSON.stringify(first).slice(0, 150));
  r = await t.call('GET', '/api/tenants/me');
  if (r.status === 403 && r.data && r.data.code === 'PASSWORD_CHANGE_REQUIRED') {
    await t.call('POST', '/api/auth/change-password', { currentPassword: temp, newPassword: 'RegTest#Pass' + uniq + 'z' });
    r = await t.call('GET', '/api/tenants/me');
  }
  check('tenant profile was created with the approval (200)', r.status === 200 && r.data.data.email === emailA && r.data.data.birth_date === '1995-04-12', r.status + JSON.stringify(r.data));
  r = await t.call('GET', '/api/admin/registrations');
  check('the new tenant cannot open registrations (403)', r.status === 403, r.status);
  r = await admin.call('GET', `/api/admin/users?search=${encodeURIComponent(emailA)}`);
  check('the created account has the Tenant role (role in the form was ignored)', r.status === 200 && r.data.data.length === 1 && r.data.data[0].role === 'Tenant', JSON.stringify(r.data).slice(0, 200));

  console.log('Rejection');
  r = await pub.call('POST', '/api/registrations', good(emailB, { full_name: "Bobby'); DROP TABLE users;-- " + uniq }));
  check('a registration with quote and SQL characters is stored safely (201)', r.status === 201, r.status + JSON.stringify(r.data));
  const refB = r.data.data && r.data.data.reference_no;
  r = await admin.call('GET', `/api/admin/registrations?search=${refB}`);
  const idB = r.data.data[0] && r.data.data[0].registration_id;
  r = await admin.call('POST', `/api/admin/registrations/${idB}/reject`, {});
  check('rejection without a reason rejected (400)', r.status === 400, r.status);
  r = await admin.call('POST', `/api/admin/registrations/${idB}/reject`, { notes: 'Could not verify identity.' });
  check('administrator rejects with a reason (200)', r.status === 200, r.status);
  r = await admin.call('POST', `/api/admin/registrations/${idB}/reject`, { notes: 'again' });
  check('cannot reject twice (409)', r.status === 409, r.status);
  r = await pub.call('POST', '/api/registrations/status', { reference_no: refB, email: emailB });
  check('applicant sees Rejected with the reason', r.status === 200 && r.data.data.status === 'Rejected' && /identity/.test(r.data.data.review_notes), JSON.stringify(r.data));
  r = await client().attempt(emailB, 'Whatever#Pass12345');
  check('a rejected registration cannot sign in (401)', r.status === 401, r.status);
  r = await pub.call('POST', '/api/registrations', good(emailB));
  check('after a rejection the person may register again (201)', r.status === 201 && r.data.data.reference_no !== refB, r.status + JSON.stringify(r.data));
  const refB2 = r.data.data && r.data.data.reference_no;
  r = await admin.call('GET', `/api/admin/registrations?search=${refB2}`);
  await admin.call('POST', `/api/admin/registrations/${r.data.data[0].registration_id}/reject`, { notes: 'Test cleanup' });

  console.log('Audit log');
  r = await admin.call('GET', '/api/admin/audit-logs?action=REGISTRATION_APPROVED&limit=5');
  check('approval is in the audit log', r.status === 200 && r.data.data.length >= 1, r.status);
  const dump = JSON.stringify((await admin.call('GET', '/api/admin/audit-logs?limit=50')).data);
  check('audit log has submission, rejection and correction events', ['REGISTRATION_SUBMITTED', 'REGISTRATION_REJECTED', 'REGISTRATION_CORRECTION_REQUESTED'].every((a) => dump.includes(a)));
  check('audit log never contains the temporary password', !dump.includes(temp));

  if (newUserId) await admin.call('POST', `/api/admin/users/${newUserId}/deactivate`);
  console.log('\nTest data left behind: registrations cannot be deleted. The test tenant account was deactivated.');
  summary();
})().catch((e) => { console.error('Test run crashed:', e.message); process.exit(1); });
