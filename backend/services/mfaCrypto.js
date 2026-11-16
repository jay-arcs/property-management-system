// Encrypts TOTP secrets at rest with AES-256-GCM. The key comes from the environment (MFA_ENCRYPTION_KEY), never from the database.
// The "aad" value (for example the user id) is authenticated together with the data, so a ciphertext copied to another account fails to decrypt.
const crypto = require('crypto');

function loadKey() {
  const key = Buffer.from(process.env.MFA_ENCRYPTION_KEY || '', 'base64');
  if (key.length !== 32) throw new Error('MFA_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
  return key;
}

function encrypt(plain, aad) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', loadKey(), iv);
  c.setAAD(Buffer.from(String(aad)));
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), ct.toString('base64')].join(':');
}

function decrypt(token, aad) {
  const [version, iv, tag, ct] = String(token).split(':');
  if (version !== 'v1' || !iv || !tag || !ct) throw new Error('Unsupported ciphertext format.');
  const d = crypto.createDecipheriv('aes-256-gcm', loadKey(), Buffer.from(iv, 'base64'));
  d.setAAD(Buffer.from(String(aad)));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
}

// Called at server start so a missing or malformed key stops the app immediately instead of failing at first login.
const assertConfigured = () => { loadKey(); };

module.exports = { encrypt, decrypt, assertConfigured };
