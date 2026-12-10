import { get, post, qs, getAll } from '../api.js';
import { h, pageHeader, dataTable, pager, statusBadge, emptyState, confirmDialog, formDialog, openDialog, buildForm, toast, money, fmtDate, fmtDateTime, nextId, alertBox, section } from '../ui.js';
import { icon } from '../icons.js';
import { go } from '../router.js';
import { barChart } from '../charts.js';

const ROLES = ['Tenant', 'Accountant', 'Property Manager'];
const BILL_STATUSES = ['Unpaid', 'Partially Paid', 'Paid', 'Overdue', 'Voided'];
const METHODS = ['Cash', 'Bank Transfer', 'Check', 'Other'].map((m) => ({ value: m, label: m }));
const UTILITIES = ['Electricity', 'Water', 'Internet', 'Gas', 'Other'].map((m) => ({ value: m, label: m }));
const isAcct = (u) => u.role === 'Accountant';
const localToday = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const toCents = (s) => { if (!/^\d+(\.\d{0,2})?$/.test(String(s || '').trim())) return 0; const [a, b = ''] = String(s).trim().split('.'); return Number(a) * 100 + Number((b + '00').slice(0, 2)); };
const fromCents = (n) => `${Math.floor(n / 100)}.${String(n % 100).padStart(2, '0')}`;
const monthLabel = (ym) => { const [y, m] = ym.split('-'); return new Date(+y, +m - 1, 1).toLocaleDateString('en-PH', { month: 'short', year: '2-digit' }); };
const period = (b) => `${fmtDate(b.period_start)} – ${fmtDate(b.period_end)}`;
const billName = (b) => `${b.bill_type === 'Utility' ? b.utility_type + ' ' : 'Rent '}bill for ${period(b)}`;

// ======================= billing page =======================
async function renderBilling(ctx) {
  const q = ctx.query, acct = isAcct(ctx.user), tenant = ctx.user.role === 'Tenant';
  const tabs = acct || tenant ? ['rent', 'utility', 'payments'] : ['rent', 'utility'];
  const tab = tabs.includes(q.tab) ? q.tab : 'rent';
  const page = Math.max(1, parseInt(q.page, 10) || 1);
  const labels = { rent: 'Rent bills', utility: 'Utility bills', payments: 'Payments' };

  const tabNav = h('nav', { class: 'tabs', 'aria-label': 'Billing sections' },
    tabs.map((t) => h('a', { href: `#/billing?tab=${t}`, 'aria-current': t === tab ? 'page' : null }, labels[t])));
  const body = tab === 'payments' ? await paymentsTab(ctx, q, page) : await billsTab(ctx, tab, q, page);

  const actions = acct ? [
    h('button', { type: 'button', class: 'btn btn-primary', onClick: () => recordPayment(ctx) }, icon('plus', { size: 18 }), 'Record payment'),
    h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => newBill(ctx, 'rent') }, 'New rent bill'),
    h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => newBill(ctx, 'utility') }, 'New utility bill'),
    h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => generate(ctx) }, 'Generate monthly rent'),
  ] : [];
  return h('div', null,
    pageHeader({ title: 'Billing', description: tenant ? 'Your rent, utility bills and payments.' : acct ? 'Bills and payments on your properties.' : 'Bill balances on your properties.', actions }),
    tabNav, body);
}

async function billsTab(ctx, tab, q, page) {
  const acct = isAcct(ctx.user), tenant = ctx.user.role === 'Tenant';
  const path = tab === 'rent' ? '/api/rent-bills' : '/api/utility-bills';
  const res = await get(path + qs({ status: q.status, search: tenant ? undefined : q.search, page, limit: 10 }));
  const sid = nextId('st'), qid = nextId('bs');
  // CHANGED in P2: staff can search by tenant name, unit number or property name. The server keeps its role and property rules.
  const filters = h('form', { class: 'filters', role: 'search', 'aria-label': 'Filter bills' },
    tenant ? null : h('div', { class: 'field' }, h('label', { for: qid }, 'Search'),
      h('input', { id: qid, name: 'search', type: 'search', value: q.search || '', maxlength: 100, placeholder: 'Tenant, unit or property' })),
    h('div', { class: 'field' }, h('label', { for: sid }, 'Status'),
      h('select', { id: sid, name: 'status', value: q.status || '' }, h('option', { value: '' }, 'All statuses'), BILL_STATUSES.map((s) => h('option', { value: s }, s)))),
    h('div', { class: 'filters-actions' }, h('button', { type: 'submit', class: 'btn btn-primary' }, 'Apply filter'),
      h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => go(`/billing?tab=${tab}`) }, 'Reset')));
  filters.addEventListener('submit', (e) => { e.preventDefault(); go('/billing' + qs({ tab, status: filters.status.value, search: filters.search ? filters.search.value.trim() : undefined })); });

  const table = res.data.length ? dataTable({
    caption: tab === 'rent' ? 'Rent bills' : 'Utility bills',
    columns: [
      ...(tenant ? [] : [{ label: 'Tenant', key: 'tenant_name' }]),
      { label: 'Unit', render: (b) => `${b.unit_number}, ${b.property}` },
      ...(tab === 'utility' ? [{ label: 'Utility', key: 'utility_type' }] : []),
      { label: 'Period', render: period }, { label: 'Due', render: (b) => fmtDate(b.due_date) },
      { label: 'Amount', align: 'end', render: (b) => money(b.amount) }, { label: 'Paid', align: 'end', render: (b) => money(b.paid) },
      { label: 'Balance', align: 'end', render: (b) => h('strong', null, money(b.outstanding)) },
      { label: 'Status', render: (b) => statusBadge(b.status) },
      ...(acct ? [{ label: 'Actions', actions: true, align: 'end', render: (b) => h('div', { class: 'cell-actions' },
        b.status !== 'Voided' && Number(b.outstanding) > 0 ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': `Record payment for ${billName(b)}`, onClick: () => recordPayment(ctx, { lease_id: b.lease_id, bill: b }) }, 'Pay') : null,
        b.status !== 'Voided' && Number(b.paid) === 0 ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': `Void ${billName(b)}`, onClick: () => voidBill(ctx, tab, b) }, 'Void') : null) }] : []),
    ], rows: res.data })
    : emptyState({ title: 'No bills found', text: q.status || q.search ? 'Try a different search or status.' : 'Bills will appear here once they are issued.' });
  return h('div', null, filters, table, pager({ page, limit: res.limit, total: res.total, onPage: (n) => go('/billing' + qs({ ...q, tab, page: n })) }));
}

async function paymentsTab(ctx, q, page) {
  const acct = isAcct(ctx.user), tenant = ctx.user.role === 'Tenant';
  const res = await get('/api/payments' + qs({ search: tenant ? undefined : q.search, page, limit: 10 }));
  let filters = null;
  if (!tenant) {
    const qid = nextId('ps');
    filters = h('form', { class: 'filters', role: 'search', 'aria-label': 'Search payments' },
      h('div', { class: 'field' }, h('label', { for: qid }, 'Search'),
        h('input', { id: qid, name: 'search', type: 'search', value: q.search || '', maxlength: 100, placeholder: 'Tenant, unit or property' })),
      h('div', { class: 'filters-actions' }, h('button', { type: 'submit', class: 'btn btn-primary' }, 'Search'),
        h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => go('/billing?tab=payments') }, 'Reset')));
    filters.addEventListener('submit', (e) => { e.preventDefault(); go('/billing' + qs({ tab: 'payments', search: filters.search.value.trim() })); });
  }
  const table = res.data.length ? dataTable({
    caption: 'Payments',
    columns: [
      { label: 'Date', render: (p) => fmtDate(p.paid_on) },
      ...(tenant ? [] : [{ label: 'Tenant', key: 'tenant_name' }]),
      { label: 'Unit', render: (p) => `${p.unit_number}, ${p.property}` },
      { label: 'Amount', align: 'end', render: (p) => money(p.amount) }, { label: 'Method', key: 'method' }, { label: 'Reference', key: 'reference_no' },
      ...(acct ? [{ label: 'Recorded by', key: 'recorded_by_name' }] : []),
      { label: 'Status', render: (p) => (p.reversed_at ? statusBadge('Reversed') : statusBadge('Recorded')) },
      { label: 'Actions', actions: true, align: 'end', render: (p) => h('div', { class: 'cell-actions' },
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': `Details of payment on ${fmtDate(p.paid_on)}, ${money(p.amount)}`, onClick: () => paymentDetails(p) }, 'Details'),
        acct && !p.reversed_at ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': `Reverse payment on ${fmtDate(p.paid_on)}, ${money(p.amount)}`, onClick: () => reversePayment(ctx, p) }, 'Reverse') : null) },
    ], rows: res.data })
    : emptyState({ title: q.search ? 'No payments found' : 'No payments yet', text: tenant ? 'Payments recorded for your lease will appear here.' : q.search ? 'Try a different search.' : 'Recorded payments will appear here.' });
  return h('div', null,
    acct ? alertBox('info', 'Payments here are recorded by accounting staff. They are not verified online. A mistake is fixed by reversing the payment and entering a new one.') : null,
    filters, table, pager({ page, limit: res.limit, total: res.total, onPage: (n) => go('/billing' + qs({ tab: 'payments', search: q.search, page: n })) }));
}

async function paymentDetails(p) {
  let d;
  try { d = (await get(`/api/payments/${p.payment_id}`)).data; } catch (e) { toast(e.message, 'error'); return; }
  openDialog({ title: 'Payment details', actions: [h('button', { type: 'button', class: 'btn btn-secondary', onClick: (e) => e.target.closest('dialog').close() }, 'Close')],
    content: h('div', null,
      h('dl', { class: 'kv', style: 'margin-bottom:1rem' },
        h('div', null, h('dt', null, 'Amount'), h('dd', null, money(d.amount))), h('div', null, h('dt', null, 'Method'), h('dd', null, d.method)),
        h('div', null, h('dt', null, 'Date received'), h('dd', null, fmtDate(d.paid_on))), h('div', null, h('dt', null, 'Reference'), h('dd', null, d.reference_no || '—')),
        d.recorded_by_name ? h('div', null, h('dt', null, 'Recorded by'), h('dd', null, d.recorded_by_name)) : null,
        d.reversed_at ? h('div', null, h('dt', null, 'Reversed'), h('dd', null, fmtDateTime(d.reversed_at))) : null),
      d.reversal_reason ? h('p', { style: 'margin-bottom:1rem' }, h('strong', null, 'Reason for reversal: '), d.reversal_reason) : null,
      h('h3', { style: 'margin-bottom:.4rem' }, 'Applied to'),
      h('ul', { class: 'plain-list' }, d.allocations.map((a) => h('li', null, `${a.rent_bill_id ? 'Rent bill' : 'Utility bill'} #${a.rent_bill_id || a.utility_bill_id}: ${money(a.amount)}`)))) });
}

// ======================= bill actions =======================
async function activeLeaseOptions() {
  const r = await getAll('/api/leases?status=Active');
  return r.data.map((l) => ({ value: l.lease_id, label: `${l.tenant_name} — unit ${l.unit_number}, ${l.property}` }));
}
async function newBill(ctx, kind) {
  let opts; try { opts = await activeLeaseOptions(); } catch (e) { toast(e.message, 'error'); return; }
  if (!opts.length) { toast('There are no active leases to bill.', 'error'); return; }
  const rent = kind === 'rent';
  formDialog({
    title: rent ? 'New rent bill' : 'New utility bill', submitLabel: 'Create bill',
    intro: rent ? 'Leave the amount blank to bill the lease monthly rent.' : null,
    fields: [
      { name: 'lease_id', label: 'Lease', type: 'select', required: true, placeholder: 'Choose a lease', options: opts },
      ...(rent ? [] : [{ name: 'utility_type', label: 'Utility', type: 'select', required: true, options: UTILITIES }]),
      { name: 'period_start', label: 'Period start', type: 'date', required: true }, { name: 'period_end', label: 'Period end', type: 'date', required: true },
      { name: 'due_date', label: 'Due date', type: 'date', required: true },
      { name: 'amount', label: 'Amount (PHP)', type: 'number', required: !rent, min: 0.01, step: '0.01' },
    ],
    onSubmit: async (v) => { await post(rent ? '/api/rent-bills' : '/api/utility-bills', v); toast('Bill created.'); go(`/billing?tab=${kind}`); ctx.reload(); },
  });
}
function generate(ctx) {
  formDialog({
    title: 'Generate monthly rent bills', submitLabel: 'Generate bills',
    intro: 'Creates one rent bill for every active lease on your properties that does not already have one for the month. Rent is not prorated.',
    fields: [{ name: 'month', label: 'Month', type: 'month', required: true, hint: 'Format: 2026-10' }], initial: { month: localToday().slice(0, 7) },
    onSubmit: async (v) => { const r = await post('/api/rent-bills/generate', v); toast(r.created ? `Created ${r.created} rent bill${r.created === 1 ? '' : 's'}.` : 'No new bills were needed for that month.'); go('/billing?tab=rent'); ctx.reload(); },
  });
}
async function voidBill(ctx, tab, b) {
  if (!(await confirmDialog({ title: 'Void this bill?', message: `${billName(b)} (${money(b.amount)}) will be cancelled. It stays on record as voided.`, confirmLabel: 'Void bill', danger: true }))) return;
  try { await post(`/api/${tab === 'rent' ? 'rent' : 'utility'}-bills/${b.bill_id}/void`); toast('Bill voided.'); ctx.reload(); } catch (e) { toast(e.message, 'error'); }
}
function reversePayment(ctx, p) {
  formDialog({ title: 'Reverse this payment?', submitLabel: 'Reverse payment', danger: true,
    intro: `The ${money(p.amount)} payment is cancelled and the bills it paid owe that money again. The record is kept.`,
    fields: [{ name: 'reason', label: 'Reason', type: 'textarea', required: true, maxlength: 500 }],
    onSubmit: async (v) => { await post(`/api/payments/${p.payment_id}/reverse`, v); toast('Payment reversed.'); ctx.reload(); } });
}

// ======================= record payment =======================
async function recordPayment(ctx, preset = {}) {
  let leases;
  try { leases = await getAll('/api/leases'); } catch (e) { toast(e.message, 'error'); return; }
  const usable = leases.data.filter((l) => ['Active', 'Expired', 'Terminated'].includes(l.status));
  if (!usable.length) { toast('There are no leases to record a payment for.', 'error'); return; }

  const form = buildForm([
    { name: 'lease_id', label: 'Lease', type: 'select', required: true, placeholder: 'Choose a lease', options: usable.map((l) => ({ value: l.lease_id, label: `${l.tenant_name} — unit ${l.unit_number}, ${l.property}` })) },
    { name: 'amount', label: 'Amount received (PHP)', type: 'number', required: true, min: 0.01, step: '0.01' },
    { name: 'method', label: 'Payment method', type: 'select', required: true, options: METHODS },
    { name: 'reference_no', label: 'Reference number', maxlength: 60, hint: 'Optional. Bank transfer or receipt number.' },
    { name: 'paid_on', label: 'Date received', type: 'date', required: true, max: localToday() },
  ], { method: 'Cash', paid_on: localToday(), lease_id: preset.lease_id || '' });

  const leaseSel = form.el.querySelector('[name=lease_id]'), amountIn = form.el.querySelector('[name=amount]');
  const rows = h('div', null, h('p', { class: 'muted' }, 'Choose a lease to see its unpaid bills.'));
  const summary = h('p', { class: 'alloc-summary', role: 'status', 'aria-live': 'polite' });
  const autoBtn = h('button', { type: 'button', class: 'btn btn-secondary btn-sm', disabled: true }, 'Fill automatically (oldest first)');
  const box = h('fieldset', null, h('legend', null, 'Apply this payment to'), rows, h('div', { style: 'margin-top:.5rem' }, autoBtn), summary);
  let bills = [];

  const allocated = () => bills.reduce((s, b) => s + toCents(b.input.value), 0);
  const refresh = () => {
    const pay = toCents(amountIn.value), got = allocated();
    summary.className = 'alloc-summary ' + (pay > 0 && got === pay ? 'alloc-ok' : got > pay ? 'alloc-bad' : '');
    summary.textContent = !bills.length ? '' : pay > 0 && got === pay ? `Fully applied: ${money(fromCents(got))}.` : got > pay
      ? `Applied ${money(fromCents(got))}, which is ${money(fromCents(got - pay))} more than the payment.` : `Applied ${money(fromCents(got))} of ${money(fromCents(pay))}. Remaining: ${money(fromCents(pay - got))}.`;
  };
  async function loadBills() {
    bills = []; autoBtn.disabled = true;
    if (!leaseSel.value) { rows.replaceChildren(h('p', { class: 'muted' }, 'Choose a lease to see its unpaid bills.')); refresh(); return; }
    rows.replaceChildren(h('p', { class: 'muted' }, 'Loading bills…'));
    try {
      const [r, u] = await Promise.all([getAll(`/api/rent-bills?leaseId=${leaseSel.value}`), getAll(`/api/utility-bills?leaseId=${leaseSel.value}`)]);
      bills = [...r.data, ...u.data].filter((b) => b.status !== 'Voided' && Number(b.outstanding) > 0).sort((a, b) => a.due_date.localeCompare(b.due_date))
        .map((b) => { const id = nextId('alloc'); const input = h('input', { id, type: 'number', min: 0, step: '0.01', max: b.outstanding, 'aria-label': `Amount to apply to ${billName(b)}`, onInput: refresh });
          return { bill: b, input, cents: toCents(b.outstanding) }; });
    } catch (e) { rows.replaceChildren(alertBox('danger', e.message)); return; }
    if (!bills.length) { rows.replaceChildren(h('p', { class: 'muted' }, 'This lease has no unpaid bills. Create a bill first.')); refresh(); return; }
    rows.replaceChildren(...bills.map(({ bill, input, cents }) => h('div', { class: 'alloc-row' },
      h('div', null, h('strong', null, billName(bill)), h('div', { class: 'muted' }, `Due ${fmtDate(bill.due_date)} · Balance ${money(bill.outstanding)}`, bill.status === 'Overdue' ? ' · Overdue' : '')),
      h('div', { class: 'alloc-input' }, input, h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': `Apply full balance to ${billName(bill)}`,
        onClick: () => { input.value = fromCents(cents); if (!toCents(amountIn.value)) amountIn.value = fromCents(allocated()); refresh(); } }, 'Full')))));
    autoBtn.disabled = false;
    if (preset.bill) { const hit = bills.find((x) => String(x.bill.bill_id) === String(preset.bill.bill_id) && x.bill.bill_type === preset.bill.bill_type); if (hit) { hit.input.value = fromCents(hit.cents); amountIn.value = fromCents(hit.cents); } preset = {}; }
    refresh();
  }
  leaseSel.addEventListener('change', loadBills);
  amountIn.addEventListener('input', refresh);
  autoBtn.addEventListener('click', () => {
    let rest = toCents(amountIn.value);
    if (!rest) { form.showErrors(['Enter the amount received first, then fill automatically.']); return; }
    for (const b of bills) { const c = Math.min(rest, b.cents); b.input.value = c ? fromCents(c) : ''; rest -= c; }
    refresh();
  });

  const submit = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Record payment');
  const cancel = h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => dlg.close() }, 'Cancel');
  form.el.append(box, h('div', { class: 'dialog-actions' }, cancel, submit));
  form.el.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!form.validate()) return;
    const v = form.values();
    const allocations = bills.filter((b) => toCents(b.input.value) > 0)
      .map((b) => ({ [b.bill.bill_type === 'Rent' ? 'rent_bill_id' : 'utility_bill_id']: b.bill.bill_id, amount: fromCents(toCents(b.input.value)) }));
    if (!allocations.length) { form.showErrors(['Enter the amount to apply to at least one bill.']); return; }
    if (allocated() !== toCents(v.amount)) { form.showErrors([`The amounts applied (${money(fromCents(allocated()))}) must add up to the payment amount (${money(fromCents(toCents(v.amount)))}).`]); return; }
    submit.disabled = true; submit.setAttribute('aria-busy', 'true');
    try { await post('/api/payments', { ...v, allocations }); toast('Payment recorded.'); dlg.close(); ctx.reload(); }
    catch (err) { form.showErrors(err.details && err.details.length ? err.details : [err.message]); }
    finally { submit.disabled = false; submit.removeAttribute('aria-busy'); }
  });
  const dlg = openDialog({ title: 'Record payment', wide: true, content: [h('p', { class: 'muted', style: 'margin-bottom:1rem' }, 'Record money you have received. It cannot be edited later, only reversed.'), form.el] });
  if (leaseSel.value) loadBills();
}

// ======================= reports (Accountant) =======================
async function renderReports(ctx) {
  const q = ctx.query, page = Math.max(1, parseInt(q.page, 10) || 1);
  const range = { from: q.from, to: q.to };
  const [col, over, pay] = await Promise.all([
    get('/api/reports/collections' + qs(range)), get('/api/reports/overdue'), get('/api/reports/payments' + qs({ ...range, page, limit: 10 })),
  ]);
  const fid = nextId('f'), tid = nextId('t');
  const filters = h('form', { class: 'filters', role: 'search', 'aria-label': 'Report period' },
    h('div', { class: 'field' }, h('label', { for: fid }, 'From'), h('input', { id: fid, name: 'from', type: 'date', value: q.from || '' })),
    h('div', { class: 'field' }, h('label', { for: tid }, 'To'), h('input', { id: tid, name: 'to', type: 'date', value: q.to || '' })),
    h('div', { class: 'filters-actions' }, h('button', { type: 'submit', class: 'btn btn-primary' }, 'Apply period'), h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => go('/reports') }, 'Reset')));
  filters.addEventListener('submit', (e) => { e.preventDefault(); go('/reports' + qs({ from: filters.from.value, to: filters.to.value })); });

  const t = col.totals;
  const stat = (label, value, hint) => h('li', null, h('div', { class: 'stat-card' }, h('p', { class: 'stat-label' }, label), h('p', { class: 'stat-value' }, money(value)), hint ? h('p', { class: 'stat-hint' }, hint) : null));
  const chart = col.rows.length ? h('div', { class: 'card', style: 'margin-top:1rem' }, barChart({ title: 'Billed and collected by month', categories: col.rows.map((r) => monthLabel(r.month)),
    series: [{ name: 'Billed', values: col.rows.map((r) => Number(r.rent_billed) + Number(r.utility_billed)), cls: 'bar-1' }, { name: 'Collected', values: col.rows.map((r) => Number(r.collected)), cls: 'bar-2' }] }))
    : emptyState({ title: 'No billing activity in this period', text: 'Try a wider date range.' });
  const csvHref = '/api/reports/payments' + qs({ ...range, format: 'csv' });

  return h('div', null,
    pageHeader({ title: 'Reports', description: `Billing and collections from ${fmtDate(col.from)} to ${fmtDate(col.to)}.` }),
    filters,
    section('Collections summary', h('ul', { class: 'stat-grid' }, stat('Rent billed', t.rent_billed), stat('Utilities billed', t.utility_billed), stat('Collected', t.collected), stat('Still outstanding', t.outstanding, 'On bills due in this period')), chart),
    section('Overdue bills', over.data.length ? h('div', null, h('p', { class: 'muted', style: 'margin-bottom:.6rem' }, `${over.count} overdue bill${over.count === 1 ? '' : 's'}, ${money(over.total_outstanding)} outstanding in total.`),
      dataTable({ caption: 'Overdue bills', columns: [
        { label: 'Type', render: (r) => (r.bill_type === 'Utility' ? r.detail : 'Rent') }, { label: 'Tenant', key: 'tenant_name' }, { label: 'Unit', render: (r) => `${r.unit_number}, ${r.property}` },
        { label: 'Due', render: (r) => fmtDate(r.due_date) }, { label: 'Days overdue', align: 'end', key: 'days_overdue' }, { label: 'Balance', align: 'end', render: (r) => h('strong', null, money(r.outstanding)) },
      ], rows: over.data })) : emptyState({ title: 'Nothing overdue', text: 'All bills on your properties are paid or not yet due.' })),
    section('Payments report', h('div', { class: 'btn-row', style: 'margin-bottom:.75rem' },
      h('a', { class: 'btn btn-secondary btn-sm', href: csvHref }, icon('download', { size: 16 }), 'Download CSV', h('span', { class: 'sr-only' }, ' of payments in this period'))),
      pay.data.length ? dataTable({ caption: 'Payments in period', columns: [
        { label: 'Date', render: (p) => fmtDate(p.paid_on) }, { label: 'Tenant', key: 'tenant_name' }, { label: 'Unit', render: (p) => `${p.unit_number}, ${p.property}` },
        { label: 'Amount', align: 'end', render: (p) => money(p.amount) }, { label: 'Method', key: 'method' }, { label: 'Reference', key: 'reference_no' }, { label: 'Recorded by', key: 'recorded_by_name' },
      ], rows: pay.data }) : emptyState({ title: 'No payments in this period' }),
      pager({ page, limit: pay.limit, total: pay.total, onPage: (n) => go('/reports' + qs({ ...q, page: n })) })));
}

export const routes = [
  { path: '/billing', title: 'Billing', roles: ROLES, nav: { label: 'Billing', icon: 'receipt' }, render: renderBilling },
  { path: '/reports', title: 'Reports', roles: ['Accountant'], nav: { label: 'Reports', icon: 'chart' }, render: renderReports },
];
