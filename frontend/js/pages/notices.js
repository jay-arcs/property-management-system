import { get, post, qs, getAll } from '../api.js';
import { h, pageHeader, pager, statusBadge, formDialog, toast, fmtDateTime, dataTable, section, tabNav, actionButton, runAction, resultsCount, listEmpty } from '../ui.js';
import { go } from '../router.js';

const TYPES = ['General', 'Maintenance', 'Inspection', 'Rent Due', 'Lease Expiry'];

async function render(ctx) {
  const q = ctx.query;
  const page = Math.max(1, parseInt(q.page, 10) || 1);
  const unreadOnly = q.unread === 'true';
  const isMgr = ctx.user.role === 'Property Manager';
  const [res, sent] = await Promise.all([
    get('/api/notices' + qs({ page, limit: 10, unread: unreadOnly ? 'true' : '' })),
    isMgr ? get('/api/notices/sent') : Promise.resolve(null),
  ]);

  const tabs = tabNav({ label: 'Show notices', items: [
    { href: '#/notices', label: 'All', current: !unreadOnly }, { href: '#/notices?unread=true', label: 'Unread only', current: unreadOnly }] });
  const noun = unreadOnly ? ['unread notice', 'unread notices'] : ['notice', 'notices'];

  const list = res.data.length
    ? h('ul', { class: 'notice-list' }, res.data.map((n) => h('li', { class: 'notice', 'data-unread': n.read_at ? 'false' : 'true' },
        h('div', { class: 'notice-top' }, h('h3', null, n.title), h('span', { class: 'badge badge-neutral' }, n.notice_type),
          n.read_at ? null : statusBadge('Unread'), h('time', { datetime: n.created_at }, fmtDateTime(n.created_at))),
        h('p', null, n.body),
        n.read_at ? null : h('div', { class: 'notice-foot' },
          actionButton({ label: 'Mark as read', icon: 'check', size: 'sm', ariaLabel: `Mark "${n.title}" as read`,
            onClick: () => runAction(() => post(`/api/notices/${n.notice_id}/read`), null, () => { window.dispatchEvent(new Event('notices-changed')); ctx.reload(); }) })))))
    : listEmpty({ path: '/notices', query: q, noun, title: unreadOnly ? 'You are all caught up' : 'No notices yet',
        text: unreadOnly ? 'There are no unread notices.' : 'Notices about rent, leases, maintenance and inspections will appear here.' });

  const parts = [
    pageHeader({ title: 'Notices', description: 'Messages about your rent, lease, maintenance and inspections.',
      actions: isMgr ? [actionButton({ label: 'Send notice', icon: 'plus', kind: 'primary', onClick: () => sendNotice(ctx) })] : [] }),
    tabs, resultsCount({ total: res.total, page, limit: res.limit, filtered: false, noun }), list, pager({ page, limit: res.limit, total: res.total, onPage: (n) => go('/notices' + qs({ ...q, page: n })) }),
  ];
  if (sent) {
    parts.push(h('div', { class: 'mt-10' }, section('Notices you sent', sent.data.length
      ? dataTable({ caption: 'Notices you sent', columns: [{ label: 'Title', key: 'title' }, { label: 'Type', key: 'notice_type' }, { label: 'Sent', render: (n) => fmtDateTime(n.created_at) },
        { label: 'Recipients', key: 'recipients', align: 'end' }, { label: 'Read', align: 'end', render: (n) => `${n.read_count} of ${n.recipients}` }], rows: sent.data })
      : h('p', { class: 'muted' }, 'You have not sent any notices yet.'))));
  }
  return h('div', null, parts);
}

// CHANGED in P2: "Send to" is either every active tenant at a property, or one tenant with an active lease.
// Former tenants are not offered; the server also refuses them.
async function sendNotice(ctx) {
  let props, leases;
  try { [props, leases] = await Promise.all([getAll('/api/properties'), getAll('/api/leases?status=Active')]); }
  catch (e) { toast(e.message, 'error'); return; }
  if (!props.data.length) { toast('You have no properties to send notices to.', 'error'); return; }
  const seen = new Set(), tenants = [];
  for (const l of leases.data) {
    if (seen.has(l.tenant_id)) continue;
    seen.add(l.tenant_id);
    tenants.push({ value: 't:' + l.tenant_id, label: `One tenant: ${l.tenant_name} (unit ${l.unit_number}, ${l.property})` });
  }
  tenants.sort((a, b) => a.label.localeCompare(b.label));
  formDialog({
    title: 'Send notice', submitLabel: 'Send notice',
    intro: 'Send to every tenant with an active lease at a property, or to one tenant with an active lease.',
    fields: [
      { name: 'send_to', label: 'Send to', type: 'select', required: true, placeholder: 'Choose who gets the notice',
        options: [...props.data.map((p) => ({ value: 'p:' + p.property_id, label: `All active tenants at ${p.name}` })), ...tenants] },
      { name: 'notice_type', label: 'Type', type: 'select', required: true, options: TYPES.map((t) => ({ value: t, label: t })) },
      { name: 'title', label: 'Title', required: true, maxlength: 150 },
      { name: 'body', label: 'Message', type: 'textarea', required: true, maxlength: 2000 },
    ],
    initial: { notice_type: 'General' },
    onSubmit: async (v) => {
      const [kind, id] = String(v.send_to).split(':');
      const body = { notice_type: v.notice_type, title: v.title, body: v.body, [kind === 't' ? 'tenant_id' : 'property_id']: Number(id) };
      const r = await post('/api/notices', body); toast(`Notice sent to ${r.data.recipients} tenant${r.data.recipients === 1 ? '' : 's'}.`); ctx.reload();
    },
  });
}

export const routes = [{ path: '/notices', title: 'Notices', roles: null, nav: { label: 'Notices', icon: 'bell', group: 'overview' }, render }];
