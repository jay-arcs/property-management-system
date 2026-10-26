// Hash router. Routes: { path: '/properties/:id', title, roles (null = everyone), nav?: {label, icon}, render(ctx) }
const compiled = [];

export function register(routes) {
  for (const r of routes) {
    const names = [];
    const re = new RegExp('^' + r.path.replace(/:[^/]+/g, (m) => { names.push(m.slice(1)); return '([^/]+)'; }) + '/?$');
    compiled.push({ ...r, re, names });
  }
}
export function match(path) {
  for (const r of compiled) {
    const m = r.re.exec(path);
    if (m) return { route: r, params: Object.fromEntries(r.names.map((n, i) => [n, decodeURIComponent(m[i + 1])])) };
  }
  return null;
}
export const allRoutes = () => compiled;
export function canAccess(path, user) {
  const m = match(path);
  return !!m && (!m.route.roles || (user && m.route.roles.includes(user.role)));
}
export function parseHash() {
  const raw = location.hash.slice(1) || '/dashboard';
  const [path, q = ''] = raw.split('?');
  return { path: path || '/dashboard', query: Object.fromEntries(new URLSearchParams(q)) };
}
export const go = (path) => { location.hash = '#' + path; };
