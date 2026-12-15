// Tiny SVG helpers for the documentation diagrams (Haven colours, one font, simple icons).
const COLOR = {
  navy: '#0B1F3A', navy2: '#16365F', navy3: '#1D4A7A', teal: '#0B7A6C', teal2: '#09665A', tealSoft: '#E3F4F1', tealLine: '#5EEAD4',
  text: '#0F1B2D', muted: '#4A5568', line: '#7A8699', border: '#C5CFDC', bg: '#F7F9FC', white: '#FFFFFF',
  info: '#E1EFFB', infoFg: '#0B4F8A', warn: '#FFF1D6', warnFg: '#7A4B00', danger: '#FDE8E8', dangerFg: '#A4161A', ok: '#E3F5EA', okFg: '#0A6B3D',
};
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function doc(w, h, body, title) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(title)}">
<title>${esc(title)}</title>
<style>text{font-family:"Plus Jakarta Sans","Segoe UI",Arial,sans-serif;fill:${COLOR.text}}.m{fill:${COLOR.muted}}.w{fill:#fff}.b{font-weight:700}.mono{font-family:Consolas,"Courier New",monospace}</style>
<defs>
<marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${COLOR.navy2}"/></marker>
<marker id="arrT" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${COLOR.teal}"/></marker>
</defs>
<rect width="${w}" height="${h}" fill="#fff"/>
${body}
</svg>`;
}

const rect = (x, y, w, h, { fill = '#fff', stroke = COLOR.border, rx = 8, dash = '', sw = 1.2 } = {}) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;

function text(x, y, s, { size = 13, bold = false, cls = '', anchor = 'start', fill = '' } = {}) {
  return `<text x="${x}" y="${y}" font-size="${size}" text-anchor="${anchor}"${bold || cls ? ` class="${[bold ? 'b' : '', cls].join(' ').trim()}"` : ''}${fill ? ` style="fill:${fill}"` : ''}>${esc(s)}</text>`;
}
// Several lines of text, one under the other
const lines = (x, y, list, opt = {}) => list.map((s, i) => text(x, y + i * ((opt.size || 13) + 4), s, opt)).join('');

// Arrow through points [[x,y],...]; label placed at a point
function arrow(pts, { color = COLOR.navy2, dash = '', both = false, label = '', at = null, width = 1.6, marker = 'arr' } = {}) {
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0]},${p[1]}`).join(' ');
  let s = `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash}"` : ''} marker-end="url(#${marker})"${both ? ` marker-start="url(#${marker})"` : ''}/>`;
  if (label) {
    const [lx, ly] = at || [(pts[0][0] + pts[pts.length - 1][0]) / 2, (pts[0][1] + pts[pts.length - 1][1]) / 2];
    const w = label.length * 6.4 + 10;
    s += `<rect x="${lx - w / 2}" y="${ly - 10}" width="${w}" height="17" rx="4" fill="#fff" stroke="none"/>` + text(lx, ly + 3, label, { size: 11, anchor: 'middle', cls: 'm' });
  }
  return s;
}

// Simple icons drawn in a size x size square (top-left x,y)
function icon(kind, x, y, size = 36, color = COLOR.navy2) {
  const s = size / 36, g = (body) => `<g transform="translate(${x},${y}) scale(${s})" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</g>`;
  switch (kind) {
    case 'user': return g('<circle cx="18" cy="12" r="6"/><path d="M6 31c1.5-7 6.5-10 12-10s10.5 3 12 10"/>');
    case 'users': return g('<circle cx="13" cy="12" r="5"/><circle cx="25" cy="13" r="4"/><path d="M3 30c1-6 5-9 10-9s9 3 10 9"/><path d="M22 21c5 0 9 3 10 8"/>');
    case 'browser': return g('<rect x="3" y="6" width="30" height="24" rx="3"/><path d="M3 12h30"/><circle cx="7" cy="9" r=".8"/><circle cx="10" cy="9" r=".8"/>');
    case 'server': return g('<rect x="6" y="4" width="24" height="12" rx="2"/><rect x="6" y="20" width="24" height="12" rx="2"/><path d="M11 10h.1M11 26h.1M16 10h9M16 26h9"/>');
    case 'db': return g('<ellipse cx="18" cy="8" rx="11" ry="4"/><path d="M7 8v20c0 2.2 4.9 4 11 4s11-1.8 11-4V8"/><path d="M7 18c0 2.2 4.9 4 11 4s11-1.8 11-4"/>');
    case 'folder': return g('<path d="M4 10a2 2 0 0 1 2-2h8l3 3h13a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/>');
    case 'lock': return g('<rect x="8" y="16" width="20" height="15" rx="2"/><path d="M12 16v-5a6 6 0 0 1 12 0v5"/><path d="M18 22v4"/>');
    case 'shield': return g('<path d="M18 4l12 5v8c0 8-5.5 13-12 15C11.5 30 6 25 6 17V9z"/><path d="M13 18l4 4 7-8"/>');
    case 'clock': return g('<circle cx="18" cy="18" r="13"/><path d="M18 10v8l5 4"/>');
    case 'cloud': return g('<path d="M10 28h17a6 6 0 0 0 .7-12A9 9 0 0 0 10.3 14 7 7 0 0 0 10 28z"/>');
    case 'phone': return g('<rect x="10" y="3" width="16" height="30" rx="3"/><path d="M16 28h4"/>');
    case 'mail': return g('<rect x="4" y="8" width="28" height="20" rx="2"/><path d="M4 10l14 10 14-10"/>');
    case 'key': return g('<circle cx="12" cy="18" r="6"/><path d="M18 18h14M27 18v5M31 18v4"/>');
    case 'gear': return g('<circle cx="18" cy="18" r="5"/><path d="M18 4v5M18 27v5M4 18h5M27 18h5M8 8l3.5 3.5M24.5 24.5L28 28M8 28l3.5-3.5M24.5 11.5L28 8"/>');
    case 'log': return g('<rect x="7" y="4" width="22" height="28" rx="2"/><path d="M12 11h12M12 17h12M12 23h8"/>');
    case 'building': return g('<path d="M6 32V8l12-4v28M18 12h12v20M4 32h28M10 12h4M10 18h4M10 24h4M22 18h4M22 24h4"/>');
    case 'receipt': return g('<path d="M8 4h20v28l-4-3-3 3-3-3-3 3-3-3-4 3z"/><path d="M13 12h10M13 18h10M13 24h6"/>');
    case 'wrench': return g('<path d="M22 6a7 7 0 0 0-6 10L6 26a3 3 0 0 0 4 4l10-10a7 7 0 0 0 10-6l-4 4-4-1-1-4z"/>');
    case 'bell': return g('<path d="M9 25V16a9 9 0 0 1 18 0v9l3 3H6z"/><path d="M15 31a3 3 0 0 0 6 0"/>');
    case 'chart': return g('<path d="M5 31h26M9 27V17M16 27V9M23 27V14M30 27V20"/>');
    case 'contract': return g('<path d="M9 4h13l6 6v22H9z"/><path d="M22 4v6h6M13 16h11M13 21h11M13 27h6"/>');
    case 'flask': return g('<path d="M14 4h8M15 4v10L7 29a2 2 0 0 0 2 3h18a2 2 0 0 0 2-3l-8-15V4"/><path d="M11 22h14"/>');
    case 'calendar': return g('<rect x="5" y="7" width="26" height="24" rx="2"/><path d="M5 14h26M12 4v6M24 4v6M11 20h4M17 20h4M23 20h3M11 25h4M17 25h4"/>');
    case 'code': return g('<path d="M13 10l-8 8 8 8M23 10l8 8-8 8M20 7l-4 22"/>');
    case 'pen': return g('<path d="M24 5l7 7L13 30H6v-7z"/><path d="M20 9l7 7"/>');
    case 'globe': return g('<circle cx="18" cy="18" r="13"/><path d="M5 18h26M18 5c-4 4-6 8.5-6 13s2 9 6 13c4-4 6-8.5 6-13s-2-9-6-13z"/>');
    case 'triangle': return g('<path d="M18 6l14 24H4z"/>');
    case 'branch': return g('<circle cx="10" cy="8" r="3.5"/><circle cx="10" cy="28" r="3.5"/><circle cx="26" cy="12" r="3.5"/><path d="M10 11.5v13M26 15.5c0 6-8 6-14 10"/>');
    default: return '';
  }
}

// A titled card: icon + title + lines
function card(x, y, w, h, { title, sub = [], ic = null, fill = '#fff', stroke = COLOR.border, titleColor = COLOR.text, size = 13 } = {}) {
  let s = rect(x, y, w, h, { fill, stroke });
  const tx = ic ? x + 52 : x + 12;
  if (ic) s += icon(ic, x + 10, y + 10, 32);
  s += text(tx, y + 24, title, { size: size + 1, bold: true, fill: titleColor });
  s += lines(tx, y + 42, sub, { size: size - 1, cls: 'm' });
  return s;
}

// Box with an icon on the left, a bold title and up to four short lines (layered architecture diagrams)
function ibox(x, y, w, h, { title, sub = [], ic, fill = '#fff', stroke = COLOR.border, strip = null, titleFill = COLOR.navy, iconColor = COLOR.navy2 }) {
  let s = rect(x, y, w, h, { fill, stroke, rx: 10, sw: 1.4 });
  if (strip) s += `<rect x="${x}" y="${y}" width="7" height="${h}" rx="3.5" fill="${strip}"/>`;
  const ix = x + (strip ? 18 : 14);
  s += icon(ic, ix, y + (h - 32) / 2, 32, iconColor);
  const tx = ix + 44, ty = y + h / 2 - (sub.length * 17) / 2 + 4;
  s += text(tx, ty, title, { size: 14.5, bold: true, fill: titleFill });
  s += sub.map((l, i) => text(tx, ty + 19 + i * 17, l, { size: 12, cls: 'm' })).join('');
  return s;
}

// Band: coloured header strip with a title, used for layers and zones
function band(x, y, w, h, title, { fill = COLOR.bg, head = COLOR.navy2, dash = '' } = {}) {
  return rect(x, y, w, h, { fill, stroke: head, dash, sw: 1.4 }) +
    `<rect x="${x}" y="${y}" width="${w}" height="24" rx="8" fill="${head}"/><rect x="${x}" y="${y + 14}" width="${w}" height="10" fill="${head}"/>` +
    text(x + 12, y + 17, title, { size: 12.5, bold: true, cls: 'w' });
}

module.exports = { COLOR, esc, doc, rect, text, lines, arrow, icon, card, ibox, band };
