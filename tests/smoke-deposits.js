// Security deposits (migration 016): received, carried over to a renewal, kept, refunded, reversed, and shown in the reports.
// Everything this test records is returned or kept by the end, so no deposit stays "held" in the test database.
const { client, check, summary, iso, has, readAll } = require('./helpers');

(async () => {
  const tenant1 = client(), tenant2 = client(), manager = client(), leasing = client(), acctOther = client(), acct = client();
  await Promise.all([
    tenant1.login('tenant1@demo.test'), tenant2.login('tenant2@demo.test'), manager.login('manager@demo.test'),
    leasing.login('leasing@demo.test'), acctOther.login('accountant@demo.test'), acct.login('accountant2@demo.test'),
  ]);
  const uniq = Date.now() % 1000000;

  let r = await manager.call('GET', '/api/tenants?search=Tina');
  const tinaId = r.data.data[0].tenant_id;
  r = await manager.call('POST', '/api/buildings/1/units', { unit_number: 'D' + uniq, unit_type: '1BR', rental_rate: '6000' });
  const U = r.data.data.unit_id;
  r = await leasing.call('POST', '/api/leases', { tenant_id: tinaId, unit_id: U, start_date: iso(-60), end_date: iso(300), monthly_rent: '6000', deposit: '12000' });
  const L = r.data.data.lease_id;
  await leasing.call('POST', `/api/leases/${L}/submit`);
  r = await manager.call('POST', `/api/leases/${L}/approve`);
  check('setup: active lease with a 12,000 deposit', r.status === 200, r.status + JSON.stringify(r.data));

  console.log('Who can see and record deposits');
  r = await acct.call('GET', `/api/deposits/${L}`);
  check('new deposit is "Not received", 12,000 due', r.status === 200 && r.data.data.status === 'Not received' && r.data.data.due === '12000.00', JSON.stringify(r.data));
  r = await readAll(tenant1, '/api/deposits');
  check('tenant sees own deposit', r.status === 200 && has(r.data.data, 'lease_id', L), r.status);
  r = await tenant2.call('GET', `/api/deposits/${L}`);
  check("other tenant cannot open it (404)", r.status === 404, r.status);
  r = await acctOther.call('GET', `/api/deposits/${L}`);
  check('unassigned accountant cannot open it (404)', r.status === 404, r.status);
  r = await manager.call('GET', `/api/deposits/${L}`);
  check('manager can view it', r.status === 200, r.status);
  const receive = (who, body) => who.call('POST', `/api/deposits/${L}/transactions`, { kind: 'Received', method: 'Cash', txn_date: iso(-1), ...body });
  r = await receive(manager, { amount: '100' });
  check('manager cannot record (403)', r.status === 403, r.status);
  r = await receive(tenant1, { amount: '100' });
  check('tenant cannot record (403)', r.status === 403, r.status);
  r = await receive(acct, { amount: '100', method: undefined });
  check('received without method rejected (400)', r.status === 400, r.status);
  r = await receive(acct, { amount: '100', txn_date: iso(3) });
  check('future date rejected (400)', r.status === 400, r.status);

  console.log('Receiving');
  r = await receive(acct, { amount: '10000', method: 'Bank Transfer', reference_no: 'DEP-' + uniq });
  check('accountant records 10,000 received (201)', r.status === 201, r.status + JSON.stringify(r.data));
  const T1 = r.data.data && r.data.data.txn_id;
  r = await receive(acct, { amount: '2000.01' });
  check('receiving more than the deposit blocked (409)', r.status === 409, r.status + JSON.stringify(r.data));
  r = await receive(acct, { amount: '2000' });
  check('remaining 2,000 received (201)', r.status === 201, r.status);
  const T2 = r.data.data && r.data.data.txn_id;
  r = await acct.call('GET', `/api/deposits/${L}`);
  check('deposit now "Held", 12,000', r.data.data.status === 'Held' && r.data.data.held === '12000.00' && r.data.data.transactions.length === 2, JSON.stringify(r.data.data));
  r = await tenant1.call('GET', `/api/deposits/${L}`);
  check('tenant view hides who recorded it', r.status === 200 && r.data.data.transactions[0].recorded_by_name === undefined, JSON.stringify(r.data));
  r = await acct.call('POST', `/api/deposits/${L}/transactions`, { kind: 'Refunded', amount: '100', method: 'Cash', txn_date: iso(0) });
  check('refund before the lease ends blocked (409)', r.status === 409, r.status);
  r = await acct.call('POST', `/api/deposits/${L}/transactions`, { kind: 'Carried over', amount: '100', txn_date: iso(0) });
  check('carry over without a renewal blocked (409)', r.status === 409, r.status);

  console.log('Reversing');
  r = await acct.call('POST', `/api/deposit-transactions/${T2}/reverse`, { reason: 'Smoke test: wrong amount' });
  check('accountant reverses the 2,000 record', r.status === 200, r.status);
  r = await acct.call('POST', `/api/deposit-transactions/${T2}/reverse`, { reason: 'again' });
  check('second reversal blocked (409)', r.status === 409, r.status);
  r = await acct.call('GET', `/api/deposits/${L}`);
  check('deposit "Partially received", 2,000 due again', r.data.data.status === 'Partially received' && r.data.data.due === '2000.00', JSON.stringify(r.data.data));
  r = await receive(acct, { amount: '2000' });
  check('2,000 received again (201)', r.status === 201, r.status);

  console.log('Reports');
  r = await acct.call('GET', `/api/reports/payments?from=${iso(-1)}&to=${iso(-1)}`);
  const row = r.status === 200 && r.data.data.find((x) => Number(x.deposit_txn_id) === Number(T1));
  check('payments report lists the deposit as "Deposit received"', !!row && row.type === 'Deposit received' && row.amount === '10000.00', r.status + JSON.stringify(r.data).slice(0, 200));
  check('reversed deposit record hidden by default', r.status === 200 && !r.data.data.some((x) => Number(x.deposit_txn_id) === Number(T2)));
  r = await acct.raw('GET', `/api/reports/payments?from=${iso(-1)}&to=${iso(-1)}&format=csv`);   // raw: the CSV is not JSON
  const csv = r.body ? r.body.toString('utf8') : '';
  check('CSV includes the deposit record', r.status === 200 && csv.startsWith('type,') && csv.includes('Deposit received') && csv.includes('DEP-' + uniq), r.status + ' ' + csv.slice(0, 120));
  r = await acctOther.call('GET', `/api/reports/payments?from=${iso(-1)}&to=${iso(-1)}`);
  check('unassigned accountant report excludes it', r.status === 200 && !r.data.data.some((x) => Number(x.deposit_txn_id) === Number(T1)), r.status);
  r = await acct.call('GET', `/api/reports/collections?from=${iso(-30)}&to=${iso(0)}`);
  check('collections report has deposit totals', r.status === 200 && Number(r.data.totals.deposits_received) >= 12000 && Number(r.data.totals.deposits_held) >= 12000, JSON.stringify(r.data.totals));

  console.log('Renewal, keeping and refunding');
  r = await leasing.call('POST', `/api/leases/${L}/renew`, { start_date: iso(301), end_date: iso(660), monthly_rent: '6500' });
  const R = r.data.data && r.data.data.lease_id;
  await leasing.call('POST', `/api/leases/${R}/submit`);
  r = await manager.call('POST', `/api/leases/${R}/approve`);
  check('setup: renewal approved', r.status === 200, r.status + JSON.stringify(r.data));
  r = await acct.call('POST', `/api/deposits/${L}/transactions`, { kind: 'Carried over', amount: '12000', txn_date: iso(0) });
  check('deposit carried over to the renewal (201)', r.status === 201, r.status + JSON.stringify(r.data));
  r = await acct.call('GET', `/api/deposits/${R}`);
  check('renewal holds 12,000 carried in', r.status === 200 && r.data.data.carried_in === '12000.00' && r.data.data.held === '12000.00', JSON.stringify(r.data.data));
  r = await acct.call('GET', `/api/deposits/${L}`);
  check('original lease deposit "Settled"', r.data.data.status === 'Settled', r.data.data.status);
  r = await acct.call('POST', `/api/deposit-transactions/${T1}/reverse`, { reason: 'Smoke test' });
  check('reversing a receipt that was carried over blocked (409)', r.status === 409, r.status);

  await manager.call('POST', `/api/leases/${R}/terminate`, { reason: 'Deposit test clean-up' });
  r = await acct.call('POST', `/api/deposits/${R}/transactions`, { kind: 'Kept', amount: '1000', txn_date: iso(0) });
  check('keeping without a reason rejected (400)', r.status === 400, r.status);
  r = await acct.call('POST', `/api/deposits/${R}/transactions`, { kind: 'Kept', amount: '1000', txn_date: iso(0), reason: 'Smoke test: damaged door' });
  check('1,000 kept with a reason (201)', r.status === 201, r.status + JSON.stringify(r.data));
  r = await acct.call('POST', `/api/deposits/${R}/transactions`, { kind: 'Refunded', amount: '11000.01', method: 'Cash', txn_date: iso(0) });
  check('refunding more than is held blocked (409)', r.status === 409, r.status);
  r = await acct.call('POST', `/api/deposits/${R}/transactions`, { kind: 'Refunded', amount: '11000', method: 'Cash', txn_date: iso(0) });
  check('remaining 11,000 refunded (201)', r.status === 201, r.status);
  r = await tenant1.call('GET', `/api/deposits/${R}`);
  check('tenant sees the deposit settled with the reason for the amount kept',
    r.status === 200 && r.data.data.status === 'Settled' && r.data.data.transactions.some((t) => t.kind === 'Kept' && /damaged door/.test(t.reason)), JSON.stringify(r.data));

  // clean-up (deposit records are permanent; all of them are settled above)
  await manager.call('POST', `/api/leases/${L}/terminate`, { reason: 'Deposit test clean-up' });
  await manager.call('POST', `/api/units/${U}/archive`);
  summary();
})().catch((e) => { console.error('Test run crashed:', e.message); process.exit(1); });
