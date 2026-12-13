// ERD drawing from catalog.json: tables in columns, crow's-foot connectors for every foreign key.
const S = require('./svg');
const { COLOR } = S;

const W = 250, ROW = 18, HEAD = 26, GAP_X = 64, GAP_Y = 28, PAD = 40;
const short = (t) => t.replace('character varying', 'varchar').replace('timestamp with time zone', 'timestamptz')
  .replace(/timestamp\(\d\) without time zone/, 'timestamp').replace('character(', 'char(').replace('integer', 'int').replace('boolean', 'bool');

function keysOf(t) {
  const pk = new Set(), fk = {};
  for (const k of t.constraints) {
    if (k.type === 'PRIMARY KEY') k.columns.forEach((c) => pk.add(c));
    if (k.type === 'FOREIGN KEY') k.columns.forEach((c) => { fk[c] = k.refTable; });
  }
  return { pk, fk };
}
const isUnique = (t, cols) => t.constraints.some((k) => (k.type === 'UNIQUE' || k.type === 'PRIMARY KEY') && k.columns.length === cols.length && k.columns.every((c) => cols.includes(c)));

// layout: array of columns; each column is a list of table names, or 'ghost:name' for a referenced table outside the group
function draw(catalog, layout, { title, compact = false } = {}) {
  const byName = Object.fromEntries(catalog.tables.map((t) => [t.name, t]));
  const boxes = [];
  let maxH = 0;
  layout.forEach((col, ci) => {
    let y = PAD + 30;
    for (const item of col) {
      const ghost = item.startsWith('ghost:'), name = ghost ? item.slice(6) : item;
      const t = byName[name];
      if (!t) throw new Error('unknown table ' + name);
      const h = ghost || compact ? HEAD + 8 : HEAD + t.columns.length * ROW + 8;
      boxes.push({ name, ghost, t, col: ci, x: PAD + ci * (W + GAP_X), y, h });
      y += h + GAP_Y;
    }
    maxH = Math.max(maxH, y);
  });
  const width = PAD * 2 + layout.length * W + (layout.length - 1) * GAP_X + 30;
  const height = maxH + PAD - GAP_Y + 20;
  const rowY = (b, col) => {
    if (b.ghost || compact) return b.y + HEAD / 2 + 2;
    const i = b.t.columns.findIndex((c) => c.name === col);
    return b.y + HEAD + 4 + i * ROW + ROW / 2;
  };

  // Connectors: one per foreign key whose table is drawn (not ghost) and whose target is drawn
  const conns = [];
  for (const b of boxes.filter((x) => !x.ghost)) {
    for (const k of b.t.constraints.filter((x) => x.type === 'FOREIGN KEY')) {
      const targets = boxes.filter((x) => x.name === k.refTable && x !== b);
      const self = k.refTable === b.name;
      const target = self ? b : targets.sort((p, q) => Math.abs(p.col - b.col) - Math.abs(q.col - b.col) || Math.abs(p.y - b.y) - Math.abs(q.y - b.y))[0];
      if (!target) continue;
      const nullable = k.columns.some((c) => !b.t.columns.find((x) => x.name === c).not_null);
      conns.push({ from: b, to: target, col: k.columns[0], one: isUnique(b.t, k.columns), nullable, self });
    }
  }
  let svg = S.text(PAD, 34, title, { size: 18, bold: true });
  // lines first, boxes on top
  const loopCount = {};
  conns.forEach((c, i) => {
    const y1 = rowY(c.from, c.col);
    const pkCol = c.to.ghost || compact ? null : (c.to.t.columns.find((x) => keysOf(c.to.t).pk.has(x.name)) || {}).name;
    const y2 = pkCol ? rowY(c.to, pkCol) : c.to.y + HEAD / 2 + 2;
    let pts, endA, endB;
    if (c.from.col === c.to.col) {               // same column: loop on the right side
      const k = (loopCount[c.from.col] = (loopCount[c.from.col] || 0) + 1);
      const xr = c.from.x + W + 10 + (k % 4) * 7;
      pts = [[c.from.x + W, y1], [xr, y1], [xr, y2], [c.to.x + W, y2]];
      endA = 'right'; endB = 'right';
    } else {
      const right = c.to.col > c.from.col;
      const x1 = right ? c.from.x + W : c.from.x, x2 = right ? c.to.x : c.to.x + W;
      const xm = (x1 + x2) / 2 + ((i % 5) - 2) * 6;
      pts = [[x1, y1], [xm, y1], [xm, y2], [x2, y2]];
      endA = right ? 'right' : 'left'; endB = right ? 'left' : 'right';
    }
    const d = pts.map((p, j) => `${j ? 'L' : 'M'}${p[0]},${p[1]}`).join(' ');
    svg += `<path d="${d}" fill="none" stroke="${COLOR.line}" stroke-width="1.3"/>`;
    svg += crow(pts[0], endA, c.one ? 'zeroOne' : 'zeroMany');               // child side: 0..1 or 0..*
    svg += crow(pts[3], endB, c.nullable ? 'zeroOne' : 'one');                 // parent side: 1 or 0..1
  });
  for (const b of boxes) svg += tableBox(b, compact);
  svg += legend(width - 300, height - 46);
  return { svg: S.doc(width, height, svg, title), width, height };
}

// Crow's-foot ends; p = end point on the box edge, side = which side of the box
function crow([x, y], side, kind) {
  const dir = side === 'right' ? 1 : -1, o = (n) => x + dir * n;
  const ln = (x1, y1, x2, y2) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${COLOR.navy2}" stroke-width="1.4"/>`;
  const circ = (cx) => `<circle cx="${cx}" cy="${y}" r="3.5" fill="#fff" stroke="${COLOR.navy2}" stroke-width="1.4"/>`;
  if (kind === 'one') return ln(o(7), y - 6, o(7), y + 6) + ln(o(11), y - 6, o(11), y + 6);
  if (kind === 'zeroOne') return ln(o(7), y - 6, o(7), y + 6) + circ(o(15));
  return ln(o(0), y - 6, o(9), y) + ln(o(0), y + 6, o(9), y) + ln(o(0), y, o(9), y) + circ(o(15));   // zero or many
}

function tableBox(b, compact) {
  const { x, y, h, t } = b;
  if (b.ghost) {
    return S.rect(x, y, W, h, { fill: COLOR.bg, stroke: COLOR.line, dash: '5 4', rx: 6 }) + S.text(x + W / 2, y + 21, `${b.name} (see its own group)`, { size: 12, anchor: 'middle', cls: 'm' });
  }
  const { pk, fk } = keysOf(t);
  let s = S.rect(x, y, W, h, { fill: '#fff', stroke: COLOR.navy2, rx: 6, sw: 1.4 });
  s += `<path d="M${x} ${y + HEAD}V${y + 6}a6 6 0 0 1 6-6h${W - 12}a6 6 0 0 1 6 6V${y + HEAD}z" fill="${COLOR.navy2}"/>`;
  s += S.text(x + 10, y + 18, t.name, { size: 13, bold: true, cls: 'w' });
  if (compact) return s;
  t.columns.forEach((c, i) => {
    const ry = y + HEAD + 4 + i * ROW;
    const key = [pk.has(c.name) ? 'PK' : '', fk[c.name] ? 'FK' : ''].filter(Boolean).join(',');
    if (i % 2) s += `<rect x="${x + 1}" y="${ry}" width="${W - 2}" height="${ROW}" fill="${COLOR.bg}"/>`;
    if (key) s += S.text(x + 8, ry + 13, key, { size: 9.5, bold: true, fill: key.includes('PK') ? COLOR.teal : COLOR.infoFg });
    s += S.text(x + 40, ry + 13, c.name, { size: 11, bold: pk.has(c.name), fill: c.not_null ? COLOR.text : COLOR.muted });
    s += S.text(x + W - 8, ry + 13, short(c.type), { size: 10, anchor: 'end', cls: 'm mono' });
  });
  return s;
}

function legend(x, y) {
  let s = S.rect(x, y, 300, 36, { fill: '#fff', stroke: COLOR.border, rx: 6 });
  const sample = (lx, kind, label) => `<line x1="${lx}" y1="${y + 13}" x2="${lx + 26}" y2="${y + 13}" stroke="${COLOR.line}"/>` + crow([lx + 26, y + 13], 'left', kind) + S.text(lx + 32, y + 17, label, { size: 10, cls: 'm' });
  s += sample(x + 10, 'zeroMany', 'zero or many') + sample(x + 110, 'one', 'exactly one') + sample(x + 205, 'zeroOne', 'zero or one');
  s += S.text(x + 10, y + 31, 'PK primary key · FK foreign key · grey name = may be empty', { size: 10, cls: 'm' });
  return s;
}

module.exports = { draw };
