'use strict';
/*
 * Lists every API endpoint by reading the route files (no server, no database).
 *   node docs/tools/api-catalog.js          prints a summary and any problem
 *   require('./api-catalog').catalog()      returns the rows for build-web-doc.js
 *
 * For each route it finds the method, the full path, who may call it
 * (requireRole / requireAuth / sign-in step / public), any rate limit or upload
 * step, and the file and line.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const ROUTES = path.join(ROOT, 'backend', 'routes');
const MOUNT = { 'auth.js': '/api/auth', 'mfa.js': '/api/auth/mfa' }; // others: /api (backend/server.js)
const ROLE_ORDER = ['Administrator', 'Property Owner', 'Property Manager', 'Leasing Officer', 'Accountant', 'Maintenance Staff', 'Tenant'];
const SHORT = {
  'Administrator': 'Admin', 'Property Owner': 'Owner', 'Property Manager': 'Manager', 'Leasing Officer': 'Leasing',
  'Accountant': 'Accountant', 'Maintenance Staff': 'Maintenance', 'Tenant': 'Tenant',
};

// Split "a, b(c, d), e" at top-level commas.
function splitArgs(s) {
  const out = []; let depth = 0, cur = '', q = null;
  for (const ch of s) {
    if (q) { cur += ch; if (ch === q) q = null; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { q = ch; cur += ch; continue; }
    if ('([{'.includes(ch)) depth++;
    if (')]}'.includes(ch)) depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

// Constants such as  const A = 'x', B = 'y';  and  const L = ['x', ...B];
function readConstants(src) {
  const consts = {};
  const resolve = (expr) => {
    expr = expr.trim();
    let m = expr.match(/^'([^']*)'$/);
    if (m) return [m[1]];
    if (expr.startsWith('...')) return resolve(expr.slice(3));
    if (/^[A-Z_]+$/.test(expr)) return consts[expr] || null;
    m = expr.match(/^\[([\s\S]*)\]$/);
    if (m) {
      const parts = splitArgs(m[1]).map(resolve);
      return parts.some((p) => p === null) ? null : parts.flat();
    }
    return null;
  };
  for (const m of src.matchAll(/^const ([A-Z_]+ *= *[\s\S]*?);\s*$/gm)) {
    for (const decl of splitArgs(m[1])) {
      const d = decl.match(/^([A-Z_]+) *= *([\s\S]+)$/);
      if (!d) continue;
      const v = resolve(d[2]);
      if (v && v.every((x) => typeof x === 'string')) consts[d[1]] = v;
    }
  }
  return { consts, resolve };
}

function routeArgs(src, start) {
  // Text from the opening "(" of router.x( up to the matching ")".
  let depth = 0, q = null;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (q) { if (ch === '\\') { i++; continue; } if (ch === q) q = null; continue; }
    if (ch === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); if (i < 0) break; continue; }
    if (ch === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i) + 1; if (i <= 0) break; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { q = ch; continue; }
    if (ch === '(') depth++;
    if (ch === ')') { depth--; if (depth === 0) return src.slice(start + 1, i); }
  }
  return '';
}

function catalog() {
  const rows = [];
  const problems = [];
  const files = fs.readdirSync(ROUTES).filter((f) => f.endsWith('.js')).sort();
  for (const file of files) {
    const src = fs.readFileSync(path.join(ROUTES, file), 'utf8');
    const { resolve } = readConstants(src);
    const mount = MOUNT[file] || '/api';
    const prefixGuards = [];
    const lineOf = (idx) => src.slice(0, idx).split('\n').length;

    for (const m of src.matchAll(/router\.(get|post|put|patch|delete|use)\(/g)) {
      const args = splitArgs(routeArgs(src, m.index + m[0].length - 1));
      const method = m[1].toUpperCase();
      const line = lineOf(m.index);
      if (method === 'USE') {
        const p = args[0] && args[0].match(/^'([^']*)'$/);
        const r = args[1] && args[1].match(/^requireRole\(([\s\S]*)\)$/);
        if (p && r) prefixGuards.push({ prefix: p[1], roles: splitArgs(r[1]).map(resolve).flat() });
        continue;
      }
      const p = args[0] && args[0].match(/^'([^']*)'$/);
      if (!p) { problems.push(`${file}:${line} path is not a plain string`); continue; }
      const sub = p[1];
      const mids = args.slice(1, -1);
      let access = null, roles = null;
      const notes = [];
      for (const mw of mids) {
        const r = mw.match(/^requireRole\(([\s\S]*)\)$/);
        if (r) {
          const list = splitArgs(r[1]).map(resolve);
          if (list.some((x) => x === null)) problems.push(`${file}:${line} could not resolve roles in ${mw}`);
          roles = list.flat().filter(Boolean);
          access = 'role';
        } else if (mw === 'requireAuth') {
          access = access || 'auth';
        } else if (/^pendingGuard\(/.test(mw)) {
          access = 'signin';
        } else if (/limiter$/i.test(mw)) {
          notes.push('rate limited');
        } else if (mw === 'receive') {
          notes.push('file upload');
        } else {
          problems.push(`${file}:${line} unknown middleware ${mw}`);
        }
      }
      for (const g of prefixGuards) {
        if (sub === g.prefix || sub.startsWith(g.prefix + '/')) { access = 'role'; roles = g.roles; }
      }
      if (!access) access = 'public';
      if (roles) roles = ROLE_ORDER.filter((x) => roles.includes(x));
      const full = mount + sub;
      rows.push({ method, path: full, access, roles, notes, file: `backend/routes/${file}`, line });
    }
  }
  // Defined directly in backend/server.js
  const server = fs.readFileSync(path.join(ROOT, 'backend', 'server.js'), 'utf8');
  const hl = server.split('\n').findIndex((l) => l.includes("app.get('/api/health'")) + 1;
  rows.unshift({ method: 'GET', path: '/api/health', access: 'public', roles: null, notes: [], file: 'backend/server.js', line: hl });
  return { rows, problems };
}

function whoText(r) {
  if (r.access === 'public') return 'Anyone (not signed in)';
  if (r.access === 'signin') return 'Signing in (password accepted)';
  if (r.access === 'auth') return 'Any signed-in user';
  if (r.roles.length === ROLE_ORDER.length) return 'All roles';
  return r.roles.map((x) => SHORT[x]).join(', ');
}

module.exports = { catalog, whoText, SHORT, ROLE_ORDER };

if (require.main === module) {
  const { rows, problems } = catalog();
  const by = {};
  for (const r of rows) by[r.access] = (by[r.access] || 0) + 1;
  console.log(`${rows.length} endpoints`, by);
  for (const r of rows) console.log(`${r.method.padEnd(6)} ${r.path.padEnd(48)} ${whoText(r).padEnd(40)} ${r.notes.join(', ').padEnd(14)} ${r.file.replace('backend/routes/', '')}:${r.line}`);
  if (problems.length) { console.log('\nPROBLEMS:'); problems.forEach((p) => console.log('  ' + p)); process.exitCode = 1; }
}
