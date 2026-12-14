// Local HTTPS. HTTPS_CERT and HTTPS_KEY name the certificate and key files (paths from the project folder).
// The main instance must use HTTPS, unless NODE_ENV=production (then a reverse proxy in front does HTTPS).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FIX = 'Make the files with: node scripts/make-cert.js, then set HTTPS_CERT=./certs/localhost.pem and HTTPS_KEY=./certs/localhost-key.pem';

function loadHttps(env, { root, instance, now = Date.now() }) {
  const errors = [], warnings = [];
  const done = (extra = {}) => ({ ok: errors.length === 0, errors, warnings, enabled: false, ...extra });
  const certSetting = env.HTTPS_CERT, keySetting = env.HTTPS_KEY;

  if (!certSetting && !keySetting) {
    if (instance === 'main' && env.NODE_ENV !== 'production') errors.push(`The main instance must use HTTPS: HTTPS_CERT and HTTPS_KEY are not set. ${FIX}`);
    return done();
  }
  if (!certSetting || !keySetting) { errors.push('Set both HTTPS_CERT and HTTPS_KEY, or neither.'); return done(); }

  const certPath = path.resolve(root, certSetting), keyPath = path.resolve(root, keySetting);
  for (const [name, p] of [['HTTPS_CERT', certPath], ['HTTPS_KEY', keyPath]]) {
    if (!fs.existsSync(p)) errors.push(`${name} file not found: ${path.relative(root, p)}. ${FIX}`);
  }
  if (errors.length) return done();

  try {
    const cert = fs.readFileSync(certPath), key = fs.readFileSync(keyPath);
    const x509 = new crypto.X509Certificate(cert);
    if (!x509.checkPrivateKey(crypto.createPrivateKey(key))) errors.push('HTTPS_KEY is not the key of the HTTPS_CERT certificate.');
    const until = Date.parse(x509.validTo);
    if (until <= now) errors.push(`The HTTPS certificate expired on ${x509.validTo}. ${FIX.replace('make-cert.js', 'make-cert.js --force')}`);
    else if (until - now < 30 * 24 * 3600 * 1000) warnings.push(`The HTTPS certificate expires on ${x509.validTo}. Make a new one with: node scripts/make-cert.js --force`);
    if (errors.length) return done();
    return done({ enabled: true, options: { cert, key }, validTo: x509.validTo });
  } catch (e) {
    errors.push(`The HTTPS certificate or key could not be read (${e.message}).`);
    return done();
  }
}

module.exports = { loadHttps };
