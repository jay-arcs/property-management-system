const { spawn } = require('child_process');
const path = require('path');

const UNIT = ['unit-mfa', 'unit-mfa-flow', 'unit-instance', 'unit-image-meta', 'unit-https', 'unit-ops'];                      // no server and no password needed
const SMOKE = ['admin', 'applications', 'complaints', 'contracts', 'finance', 'deposits', 'leasing', 'maintenance', 'filters', 'ops', 'tenants-archive', 'lease-return-cancel', 'lease-renewal',
               'permissions', 'photos', 'properties', 'property-access', 'registration', 'password-history', 'e2e'];

const args = process.argv.slice(2);
const password = args[0] && !args[0].startsWith('--') ? args[0] : null;
if (!password) { console.error('Pass the demo password as the first argument: node tests/run-all.js $pw'); process.exit(1); }
const onlyAt = args.indexOf('--only');
const only = onlyAt !== -1 ? String(args[onlyAt + 1] || '').split(',').map((s) => s.trim().replace(/^smoke-/, '')).filter(Boolean) : null;
if (only && !only.length) { console.error('After --only, name the tests, for example: --only e2e,finance'); process.exit(1); }
const unknown = (only || []).filter((t) => !SMOKE.includes(t) && t !== 'mfa');
if (unknown.length) { console.error(`Unknown test name(s): ${unknown.join(', ')}. Known: ${SMOKE.join(', ')}, mfa`); process.exit(1); }

const plan = only
  ? only.map((t) => ({ name: 'smoke-' + t, file: `smoke-${t}.js`, pw: true }))
  : [...UNIT.map((t) => ({ name: t, file: `${t}.js`, pw: false })),
     ...SMOKE.map((t) => ({ name: 'smoke-' + t, file: `smoke-${t}.js`, pw: true })),
     ...(args.includes('--mfa') ? [{ name: 'smoke-mfa', file: 'smoke-mfa.js', pw: true }] : [])];

function run(test) {
  return new Promise((resolve) => {
    const started = Date.now();
    let out = '';
    const child = spawn(process.execPath, [path.join(__dirname, test.file), ...(test.pw ? [password] : [])],
      { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
    const take = (stream, sink) => stream.on('data', (d) => { const s = d.toString(); out += s; sink.write(s); });
    take(child.stdout, process.stdout);
    take(child.stderr, process.stderr);
    child.on('close', (code) => {
      const m = [...out.matchAll(/(\d+) passed, (\d+) failed/g)].pop();
      resolve({ name: test.name, passed: m ? Number(m[1]) : null, failed: m ? Number(m[2]) : null,
                cleanup: (out.match(/CLEAN-UP FAILED/g) || []).length, code, seconds: Math.round((Date.now() - started) / 1000) });
    });
  });
}

(async () => {
  if (plan.some((t) => t.pw)) {
    const BASE = process.env.BASE || 'http://localhost:3100';
    let d = null;
    try { d = await (await fetch(BASE + '/api/health')).json(); } catch {}
    if (!d || d.instance !== 'test') {
      console.error(`STOPPED: ${BASE} is not the test instance (it reports ${d && d.instance ? `instance "${d.instance}"` : 'no instance'}). No test was run.`);
      process.exit(2);
    }
  }
  const results = [];
  for (const test of plan) {
    console.log(`\n===== ${test.name} =====`);
    results.push(await run(test));
  }
  const ok = (r) => r.code === 0 && r.failed === 0 && r.cleanup === 0;
  console.log('\n===== Summary =====');
  console.table(results.map((r) => ({ test: r.name, passed: r.passed ?? '?', failed: r.failed ?? '?', 'clean-up failed': r.cleanup,
    exit: r.code, seconds: r.seconds, result: ok(r) ? 'PASS' : 'FAIL' })));
  const bad = results.filter((r) => !ok(r));
  const total = results.reduce((s, r) => s + (r.passed || 0), 0);
  console.log(bad.length ? `${bad.length} of ${results.length} tests FAILED: ${bad.map((r) => r.name).join(', ')}`
                         : `All ${results.length} tests passed (${total} checks).`);
  process.exit(bad.length ? 1 : 0);
})();
