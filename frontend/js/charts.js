import { h, money, dataTable, nextId } from './ui.js';

// Horizontal stacked bar (e.g. unit occupancy)
export function stackedBar({ label, segments }) {
  const total = segments.reduce((s, x) => s + x.value, 0);
  const summary = `${label}: ` + segments.map((s) => `${s.value} ${s.label}`).join(', ');
  return h('div', { class: 'chart' },
    h('div', { class: 'stackbar', role: 'img', 'aria-label': summary },
      total ? segments.filter((s) => s.value > 0).map((s) => h('span', { class: s.cls, style: `width:${(s.value / total) * 100}%` })) : null),
    h('ul', { class: 'legend' }, segments.map((s) => h('li', null, h('span', { class: `dot ${s.cls}`, 'aria-hidden': 'true' }), `${s.label}: `, h('strong', null, String(s.value))))));
}

// Donut (S3): segments of one total, with a value in the middle
export function donutChart({ label, segments, center, centerLabel }) {
  const total = segments.reduce((s, x) => s + x.value, 0);
  const NS = 'http://www.w3.org/2000/svg', R = 52, C = 2 * Math.PI * R;
  const el = (tag, attrs, text) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (text !== undefined) e.textContent = text; return e; };
  const summary = `${label}: ` + segments.map((s) => `${s.value} ${s.label}`).join(', ');
  const svg = el('svg', { viewBox: '0 0 140 140', class: 'donut', role: 'img', 'aria-label': summary });
  svg.append(el('circle', { cx: 70, cy: 70, r: R, class: 'donut-track' }));
  const shown = segments.filter((s) => s.value > 0), gap = shown.length > 1 ? 2 : 0;
  let offset = 0;
  for (const s of shown) {
    const len = (s.value / total) * C;
    svg.append(el('circle', { cx: 70, cy: 70, r: R, class: `donut-seg ${s.cls}`, 'stroke-dasharray': `${Math.max(len - gap, 0.5)} ${C}`, 'stroke-dashoffset': String(-offset), transform: 'rotate(-90 70 70)' }));
    offset += len;
  }
  svg.append(el('text', { x: 70, y: 70, class: 'donut-value', 'text-anchor': 'middle' }, center), el('text', { x: 70, y: 88, class: 'donut-label', 'text-anchor': 'middle' }, centerLabel));
  const pct = (v) => (total ? ` (${Math.round((v / total) * 100)}%)` : '');
  return h('div', { class: 'chart donut-wrap' }, svg,
    h('ul', { class: 'legend legend-stack' }, segments.map((s) => h('li', null, h('span', { class: `dot ${s.cls}`, 'aria-hidden': 'true' }), `${s.label}: `, h('strong', null, String(s.value)), pct(s.value)))));
}

// Grouped bars: categories on x, up to two series. Values are plain numbers.
export function barChart({ title, categories, series, format = money }) {
  const W = 640, H = 270, L = 64, R = 12, T = 14, B = 34;
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  const nice = (() => { const p = Math.pow(10, Math.floor(Math.log10(max))); const n = max / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; })();
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs, text) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (text !== undefined) e.textContent = text; return e; };
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${title}. ` + categories.map((c, i) => `${c}: ` + series.map((s) => `${s.name} ${format(s.values[i])}`).join(', ')).join('; ') });
  // The second series (bar-2) is filled with the Lagoon gradient; its colours come from CSS (.lagoon-1, .lagoon-2)
  const gid = nextId('lagoon');
  const grad = el('linearGradient', { id: gid, x1: '0', y1: '1', x2: '0', y2: '0' });
  grad.append(el('stop', { offset: '0', class: 'lagoon-1' }), el('stop', { offset: '1', class: 'lagoon-2' }));
  const defs = el('defs', {}); defs.append(grad); svg.append(defs);
  const plotH = H - T - B, plotW = W - L - R;
  for (let i = 0; i <= 4; i++) {
    const y = T + plotH - (plotH * i) / 4;
    svg.append(el('line', { x1: L, x2: W - R, y1: y, y2: y, class: 'grid' }), el('text', { x: L - 8, y: y + 4, 'text-anchor': 'end' }, shortMoney((nice * i) / 4)));
  }
  const groupW = plotW / categories.length, barW = Math.min(34, (groupW - 12) / series.length);
  categories.forEach((c, i) => {
    const gx = L + groupW * i + (groupW - barW * series.length) / 2;
    series.forEach((s, j) => {
      const v = s.values[i], bh = (v / nice) * plotH;
      const bar = el('rect', { x: gx + j * barW, y: T + plotH - bh, width: barW - 2, height: Math.max(bh, 0), class: s.cls, rx: 4 });
      if (s.cls === 'bar-2') bar.style.fill = `url(#${gid})`;
      svg.append(bar);
    });
    svg.append(el('text', { x: L + groupW * i + groupW / 2, y: H - 12, 'text-anchor': 'middle' }, c));
  });
  const legend = h('ul', { class: 'legend' }, series.map((s) => h('li', null,
    h('span', { class: `dot dot-${s.cls === 'bar-1' ? 1 : 2}`, 'aria-hidden': 'true' }), s.name)));
  const table = dataTable({ caption: `${title} (data table)`, columns: [{ label: 'Month', render: (r) => r.c },
    ...series.map((s, j) => ({ label: s.name, align: 'end', render: (r) => format(r.v[j]) }))],
    rows: categories.map((c, i) => ({ c, v: series.map((s) => s.values[i]) })) });
  return h('div', { class: 'chart' }, svg, legend, h('details', { class: 'data-details' }, h('summary', null, 'View data as a table'), table));
}
function shortMoney(v) { return v >= 1e6 ? `₱${v / 1e6}M` : v >= 1e3 ? `₱${v / 1e3}k` : `₱${v}`; }
