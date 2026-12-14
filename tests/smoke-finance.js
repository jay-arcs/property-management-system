const { client, check, summary, iso, has, readAll } = require('./helpers');

(async () => {
  const tenant1 = client(), tenant2 = client(), manager = client(), leasing = client();
  const acctOther = client(), acct = client(), maint = client();
  await Promise.all([
    tenant1.login('tenant1@demo.test'), tenant2.login('tenant2@demo.test'), manager.login('manager@demo.test'),
    leasing.login('leasing@demo.test'), acctOther.login('accountant@demo.test'), acct.login('accountant2@demo.test'),
    maint.login('maint@demo.test'),
  ]);
  const uniq = Date.now() % 1000000;

  let r = await manager.call('GET', '/api/tenants?search=Tina');
  const tinaId = r.data.data[0].tenant_id;
  r = await manager.call('POST', '/api/buildings/1/units', { unit_number: 'F' + uniq, unit_type: '1BR', rental_rate: '5000' });
  const U = r.data.data.unit_id;
  r = await leasing.call('POST', '/api/leases', { tenant_id: tinaId, unit_id: U, start_date: iso(-60), end_date: iso(300), monthly_rent: '5000' });
  const L = r.data.data.lease_id;
  await leasing.call('POST', `/api/leases/${L}/submit`);
  r = await manager.call('POST', `/api/leases/${L}/approve`);
  check('setup: active lease created', r.status === 200, r.status + JSON.stringify(r.data));

  console.log('Creating bills');
  r = await tenant1.call('POST', '/api/rent-bills', { lease_id: L, period_start: iso(-45), period_end: iso(-16), due_date: iso(-40) });
  check('tenant cannot create bills (403)', r.status === 403, r.status);
  r = await manager.call('POST', '/api/rent-bills', { lease_id: L, period_start: iso(-45), period_end: iso(-16), due_date: iso(-40) });
  check('property manager cannot create bills (403)', r.status === 403, r.status);
  r = await acctOther.call('POST', '/api/rent-bills', { lease_id: L, period_start: iso(-45), period_end: iso(-16), due_date: iso(-40) });
  check('accountant not assigned to the property gets 404', r.status === 404, r.status);
  r = await acct.call('POST', '/api/rent-bills', { lease_id: L, period_start: iso(-45), period_end: iso(-16), due_date: iso(-40), amount: '0' });
  check('zero amount rejected (400)', r.status === 400, r.status);
  r = await acct.call('POST', '/api/rent-bills', { lease_id: L, period_start: iso(-90), period_end: iso(-80), due_date: iso(-75) });
  check('period before lease start rejected (400)', r.status === 400, r.status);
  r = await acct.call('POST', '/api/rent-bills', { lease_id: L, period_start: iso(-45), period_end: iso(-16), due_date: iso(-40), amount: '5000.00' });
  check('accountant creates overdue rent bill (201)', r.status === 201, r.status + JSON.stringify(r.data));
  const B1 = r.data.data && r.data.data.bill_id;
  r = await acct.call('POST', '/api/rent-bills', { lease_id: L, period_start: iso(-30), period_end: iso(-10), due_date: iso(-25) });
  check('overlapping billing period rejected (409)', r.status === 409, r.status);
  r = await acct.call('POST', '/api/rent-bills', { lease_id: L, period_start: iso(-15), period_end: iso(14), due_date: iso(10) });
  check('second bill defaults to lease rent (201)', r.status === 201, r.status + JSON.stringify(r.data));
  const B2 = r.data.data && r.data.data.bill_id;
  r = await acct.call('GET', `/api/rent-bills/${B2}`);
  check('default amount equals monthly rent', r.status === 200 && Number(r.data.data.amount) === 5000 && r.data.data.status === 'Unpaid', JSON.stringify(r.data));
  r = await acct.call('POST', '/api/rent-bills/generate', { month: 'October' });
  check('bad month rejected (400)', r.status === 400, r.status);
  r = await acct.call('POST', '/api/rent-bills/generate', { month: iso(0).slice(0, 7) });
  check('generate bills works (200)', r.status === 200 && typeof r.data.created === 'number', r.status + JSON.stringify(r.data));
  r = await acct.call('POST', '/api/rent-bills/generate', { month: iso(0).slice(0, 7) });
  check('generate again creates nothing (idempotent)', r.status === 200 && r.data.created === 0, JSON.stringify(r.data));
  r = await acct.call('POST', '/api/utility-bills', { lease_id: L, utility_type: 'Water', period_start: iso(-30), period_end: iso(-1), due_date: iso(-5), amount: '650.00' });
  check('accountant creates utility bill (201)', r.status === 201, r.status + JSON.stringify(r.data));
  const UB = r.data.data && r.data.data.bill_id;

  console.log('Who can see bills');
  // CHANGED in Phase 5: every page is read (readAll); this list is not sorted newest first.
  r = await readAll(tenant1, '/api/rent-bills');
  check('tenant sees own overdue bill', r.status === 200 && r.data.data.some((b) => Number(b.bill_id) === Number(B1) && b.status === 'Overdue'), r.status);
  r = await readAll(tenant2, '/api/rent-bills');
  check("other tenant's list excludes it", r.status === 200 && !has(r.data.data, 'bill_id', B1), r.status);
  r = await tenant2.call('GET', `/api/rent-bills/${B1}`);
  check("tenant cannot open another tenant's bill (404)", r.status === 404, r.status);
  r = await maint.call('GET', '/api/rent-bills');
  check('maintenance staff cannot see bills (403)', r.status === 403, r.status);
  r = await manager.call('GET', `/api/rent-bills/${B1}`);
  check('manager can see bill balance', r.status === 200, r.status);
  r = await acctOther.call('GET', `/api/rent-bills/${B1}`);
  check('unassigned accountant cannot see bill (404)', r.status === 404, r.status);

  console.log('Payments');
  r = await tenant1.call('POST', '/api/payments', { lease_id: L, amount: '100', method: 'Cash', paid_on: iso(-1), allocations: [{ rent_bill_id: B1, amount: '100' }] });
  check('tenant cannot record payments (403)', r.status === 403, r.status);
  r = await manager.call('POST', '/api/payments', { lease_id: L, amount: '100', method: 'Cash', paid_on: iso(-1), allocations: [{ rent_bill_id: B1, amount: '100' }] });
  check('manager cannot record payments (403)', r.status === 403, r.status);
  r = await acct.call('POST', '/api/payments', { lease_id: L, amount: '100', method: 'Cash', paid_on: iso(-1), allocations: [{ rent_bill_id: B1, amount: '50' }] });
  check('allocations not matching amount rejected (400)', r.status === 400, r.status);
  r = await acct.call('POST', '/api/payments', { lease_id: L, amount: '100', method: 'Cash', paid_on: iso(5), allocations: [{ rent_bill_id: B1, amount: '100' }] });
  check('future payment date rejected (400)', r.status === 400, r.status);
  r = await acct.call('GET', '/api/rent-bills?leaseId=1');
  const foreign = r.data.data && r.data.data[0] && r.data.data[0].bill_id;
  if (foreign) {
    r = await acct.call('POST', '/api/payments', { lease_id: L, amount: '100', method: 'Cash', paid_on: iso(-1), allocations: [{ rent_bill_id: foreign, amount: '100' }] });
    check("payment cannot be allocated to another lease's bill (400)", r.status === 400, r.status);
  }
  r = await acct.call('POST', '/api/payments', { lease_id: L, amount: '2000', method: 'Cash', paid_on: iso(-1), allocations: [{ rent_bill_id: B1, amount: '2000' }] });
  check('partial payment recorded (201)', r.status === 201, r.status + JSON.stringify(r.data));
  const P1 = r.data.data && r.data.data.payment_id;
  r = await acct.call('GET', `/api/rent-bills/${B1}`);
  check('partial payment reduces balance, bill still overdue', r.data.data && Number(r.data.data.outstanding) === 3000 && r.data.data.status === 'Overdue', JSON.stringify(r.data));
  r = await acct.call('POST', '/api/payments', { lease_id: L, amount: '3500', method: 'Cash', paid_on: iso(-1), allocations: [{ rent_bill_id: B1, amount: '3500' }] });
  check('overpaying a bill is blocked (409)', r.status === 409, r.status + JSON.stringify(r.data));
  r = await acct.call('GET', `/api/rent-bills/${B1}`);
  check('failed payment left balance unchanged (rolled back)', Number(r.data.data.outstanding) === 3000, JSON.stringify(r.data));
  const ref = 'REF' + uniq;
  r = await acct.call('POST', '/api/payments', { lease_id: L, amount: '3000', method: 'Bank Transfer', reference_no: ref, paid_on: iso(-1), allocations: [{ rent_bill_id: B1, amount: '3000' }] });
  check('payment settling the bill (201)', r.status === 201, r.status + JSON.stringify(r.data));
  const P2 = r.data.data && r.data.data.payment_id;
  r = await acct.call('GET', `/api/rent-bills/${B1}`);
  check('fully settled bill is Paid, not overdue', r.data.data && r.data.data.status === 'Paid' && Number(r.data.data.outstanding) === 0, JSON.stringify(r.data));
  r = await acct.call('POST', '/api/payments', { lease_id: L, amount: '10', method: 'Bank Transfer', reference_no: ref, paid_on: iso(-1), allocations: [{ rent_bill_id: B2, amount: '10' }] });
  check('duplicate reference number rejected (409)', r.status === 409, r.status);
  r = await acct.call('POST', '/api/payments', { lease_id: L, amount: '1000', method: 'Cash', paid_on: iso(-1), allocations: [{ rent_bill_id: B2, amount: '600' }, { utility_bill_id: UB, amount: '400' }] });
  check('one payment split across rent and utility bills (201)', r.status === 201, r.status + JSON.stringify(r.data));
  r = await acct.call('GET', `/api/utility-bills/${UB}`);
  check('utility balance correct (250 outstanding, overdue)', r.data.data && Number(r.data.data.outstanding) === 250 && r.data.data.status === 'Overdue', JSON.stringify(r.data));
  r = await acct.call('GET', `/api/rent-bills/${B2}`);
  check('rent bill shows Partially Paid', r.data.data && r.data.data.status === 'Partially Paid' && Number(r.data.data.outstanding) === 4400, JSON.stringify(r.data));

  console.log('Reversals and voids');
  r = await tenant1.call('POST', `/api/payments/${P2}/reverse`, { reason: 'x' });
  check('tenant cannot reverse payment (403)', r.status === 403, r.status);
  r = await acct.call('POST', `/api/payments/${P2}/reverse`, {});
  check('reversal without reason rejected (400)', r.status === 400, r.status);
  r = await acct.call('POST', `/api/payments/${P2}/reverse`, { reason: 'Bounced transfer (test)' });
  check('accountant reverses payment (200)', r.status === 200, r.status);
  r = await acct.call('GET', `/api/rent-bills/${B1}`);
  check('reversal restores balance and overdue status', r.data.data && Number(r.data.data.outstanding) === 3000 && r.data.data.status === 'Overdue', JSON.stringify(r.data));
  r = await acct.call('POST', `/api/payments/${P2}/reverse`, { reason: 'again' });
  check('cannot reverse twice (409)', r.status === 409, r.status);
  r = await acct.call('POST', `/api/rent-bills/${B2}/void`);
  check('bill with payments cannot be voided (409)', r.status === 409, r.status);
  r = await acct.call('POST', '/api/rent-bills', { lease_id: L, period_start: iso(20), period_end: iso(25), due_date: iso(25), amount: '100' });
  const B3 = r.data.data && r.data.data.bill_id;
  r = await acct.call('POST', `/api/rent-bills/${B3}/void`);
  check('unpaid bill can be voided (200)', r.status === 200, r.status);
  r = await acct.call('GET', `/api/rent-bills/${B3}`);
  check('voided bill shows Voided', r.data.data && r.data.data.status === 'Voided', JSON.stringify(r.data));
  r = await acct.call('POST', '/api/payments', { lease_id: L, amount: '50', method: 'Cash', paid_on: iso(-1), allocations: [{ rent_bill_id: B3, amount: '50' }] });
  check('payment to voided bill rejected (400)', r.status === 400, r.status);

  console.log('Payment privacy and reports');
  r = await tenant1.call('GET', '/api/payments');
  check('tenant sees own payment history', r.status === 200 && has(r.data.data, 'payment_id', P1), r.status);
  check('tenant history hides internal fields', r.data.data[0] && r.data.data[0].recorded_by_name === undefined);
  r = await tenant2.call('GET', '/api/payments');
  check("other tenant's payment history excludes it", r.status === 200 && !has(r.data.data, 'payment_id', P1), r.status);
  r = await tenant2.call('GET', `/api/payments/${P1}`);
  check("tenant cannot open another tenant's payment (404)", r.status === 404, r.status);
  r = await manager.call('GET', '/api/payments');
  check('manager cannot see payments (403)', r.status === 403, r.status);
  r = await manager.call('GET', '/api/reports/payments');
  check('manager cannot see detailed payment report (403)', r.status === 403, r.status);
  r = await tenant1.call('GET', '/api/reports/payments');
  check('tenant cannot see payment report (403)', r.status === 403, r.status);
  r = await leasing.call('GET', '/api/reports/collections');
  check('leasing officer cannot see collections report (403)', r.status === 403, r.status);
  // Every page of the report (newest first, at most 50 a page): rows left by earlier runs, payments and
  // deposit records dated today, can push this test's payment off the first page.
  const allReportRows = async (who, query) => {
    const rows = [];
    for (let page = 1; page <= 200; page++) {
      const x = await who.call('GET', `/api/reports/payments?${query}${query ? '&' : ''}limit=50&page=${page}`);
      if (x.status !== 200) return { status: x.status, rows };
      rows.push(...x.data.data);
      if (rows.length >= x.data.total || !x.data.data.length) break;
    }
    return { status: 200, rows };
  };
  r = await allReportRows(acctOther, '');
  check('unassigned accountant report excludes this payment', r.status === 200 && !has(r.rows, 'payment_id', P1), r.status);
  r = await allReportRows(acct, `from=${iso(-10)}&to=${iso(0)}`);
  check('accountant payment report includes payment', r.status === 200 && has(r.rows, 'payment_id', P1), r.status);
  r = { status: r.status, data: { data: r.rows } };       // the next check reads r.data.data
  check('reversed payments hidden from report by default', !has(r.data.data, 'payment_id', P2));
  r = await acct.call('GET', `/api/reports/payments?from=${iso(-10)}&to=${iso(0)}&format=csv`);
  check('CSV export works (200)', r.status === 200, r.status);
  r = await acct.call('GET', `/api/reports/collections?from=${iso(-90)}&to=${iso(0)}`);
  check('collections report: collected >= 3000', r.status === 200 && Number(r.data.totals.collected) >= 3000 && Array.isArray(r.data.rows), JSON.stringify(r.data).slice(0, 200));
  r = await acct.call('GET', '/api/reports/overdue');
  check('overdue report lists the overdue rent bill', r.status === 200 && r.data.data.some((x) => x.bill_type === 'Rent' && Number(x.bill_id) === Number(B1)), r.status);
  r = await manager.call('GET', '/api/reports/overdue');
  check('manager can see overdue balances (no payment detail)', r.status === 200 && Number(r.data.count) >= 1, r.status);
  r = await tenant1.call('GET', '/api/reports/overdue');
  check('tenant cannot see overdue report (403)', r.status === 403, r.status);

  // cleanup
  await manager.call('POST', `/api/leases/${L}/terminate`, { reason: 'Finance test cleanup' });
  await manager.call('POST', `/api/units/${U}/archive`);
  summary();
})().catch((e) => { console.error('Test run crashed:', e.message); process.exit(1); });
