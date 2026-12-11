// Rewrites chosen KEY=value lines of a settings file and keeps every other line (comments, order, line endings).
// Used by update-env-test.js and make-env-demo.js. Never prints values.
const crypto = require('crypto');

function setKeys(text, values) {
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const done = new Set();
  const out = lines.map((line) => {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
    if (!m || !(m[1] in values)) return line;
    if (done.has(m[1])) return '# (duplicate removed by setup script) ' + m[1];
    done.add(m[1]);
    return `${m[1]}=${values[m[1]]}`;
  });
  const missing = Object.keys(values).filter((k) => !done.has(k));
  if (missing.length) out.push('', '# Added by the Phase 5 D1 setup script', ...missing.map((k) => `${k}=${values[k]}`));
  return out.join(eol) + eol;
}

const newSecret = () => crypto.randomBytes(48).toString('hex');      // 96 characters, like the existing secret

module.exports = { setKeys, newSecret };
