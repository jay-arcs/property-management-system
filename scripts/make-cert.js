// Makes the local HTTPS certificate in certs/ (ignored by Git): node scripts/make-cert.js [--force]
// A small local CA, limited to localhost and 127.0.0.1, signs the server certificate.
// The CA's private key is deleted at the end, so it can never sign anything else.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const DIR = path.join(__dirname, '..', 'certs');
const OUT = { ca: path.join(DIR, 'haven-local-ca.pem'), cert: path.join(DIR, 'localhost.pem'), key: path.join(DIR, 'localhost-key.pem') };
const DAYS = '825';

const GIT_OPENSSL = 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe';
const openssl = process.env.OPENSSL || (fs.existsSync(GIT_OPENSSL) ? GIT_OPENSSL : 'openssl');
const run = (args) => execFileSync(openssl, args, { stdio: ['ignore', 'ignore', 'pipe'] });

if (!process.argv.includes('--force') && Object.values(OUT).some((f) => fs.existsSync(f))) {
  console.error('certs/ already has a certificate. Run with --force to replace it (then trust the new CA again).');
  process.exit(1);
}
fs.mkdirSync(DIR, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'haven-cert-'));
const tmp = (n) => path.join(work, n);

try {
  // 1. Local CA (name-constrained, so even if trusted it is only good for localhost)
  run(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', DAYS,
    '-keyout', tmp('ca-key.pem'), '-out', tmp('ca.pem'), '-subj', '/CN=Haven local development CA',
    '-addext', 'basicConstraints=critical,CA:TRUE,pathlen:0',
    '-addext', 'keyUsage=critical,keyCertSign,cRLSign',
    '-addext', 'nameConstraints=critical,permitted;DNS:localhost,permitted;IP:127.0.0.1/255.255.255.255']);

  // 2. Server key and certificate for localhost, signed by the CA
  run(['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-keyout', tmp('key.pem'), '-out', tmp('req.csr'), '-subj', '/CN=localhost']);
  fs.writeFileSync(tmp('ext.cnf'), [
    'basicConstraints=critical,CA:FALSE',
    'keyUsage=critical,digitalSignature,keyEncipherment',
    'extendedKeyUsage=serverAuth',
    'subjectAltName=DNS:localhost,IP:127.0.0.1',
  ].join('\n') + '\n');
  run(['x509', '-req', '-in', tmp('req.csr'), '-CA', tmp('ca.pem'), '-CAkey', tmp('ca-key.pem'),
    '-set_serial', '0x' + crypto.randomBytes(16).toString('hex'), '-days', DAYS, '-sha256',
    '-extfile', tmp('ext.cnf'), '-out', tmp('cert.pem')]);

  // 3. Check the chain before replacing anything
  const ca = new crypto.X509Certificate(fs.readFileSync(tmp('ca.pem')));
  const cert = new crypto.X509Certificate(fs.readFileSync(tmp('cert.pem')));
  const key = crypto.createPrivateKey(fs.readFileSync(tmp('key.pem')));
  if (!cert.verify(ca.publicKey) || !cert.checkPrivateKey(key) || !cert.checkHost('localhost') || !cert.checkIP('127.0.0.1')) {
    throw new Error('the new certificate did not pass its own checks');
  }

  fs.copyFileSync(tmp('ca.pem'), OUT.ca);
  fs.copyFileSync(tmp('cert.pem'), OUT.cert);
  fs.copyFileSync(tmp('key.pem'), OUT.key);
  console.log(`Made certs/localhost.pem, certs/localhost-key.pem and certs/haven-local-ca.pem (valid until ${cert.validTo}).`);
  console.log('The CA private key was deleted. Keep localhost-key.pem private: it is never committed.');
} catch (e) {
  console.error('Certificate NOT made: ' + (e.stderr ? String(e.stderr).trim() : e.message));
  process.exitCode = 1;
} finally {
  fs.rmSync(work, { recursive: true, force: true });   // removes the CA key and other temporary files
}
