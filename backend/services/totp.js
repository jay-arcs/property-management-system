// TOTP (RFC 6238) built on RFC 4226 HOTP using only Node's crypto module.
// SHA-1, 6 digits, 30-second steps: the settings every authenticator app (Google, Microsoft, Authy...) supports.
const crypto = require('crypto');

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_SECONDS = 30;
const DIGITS = 6;

function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}
function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/=+$/, '').replace(/\s+/g, '');
  let bits = 0, value = 0; const out = [];
  for (const ch of clean) {
    const idx = ALPHABET.indexOf(ch);
    if (idx === -1) throw new Error('Invalid base32 character.');
    value = (value << 5) | idx; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

const generateSecret = () => base32Encode(crypto.randomBytes(20));      // 160 bits, as recommended by RFC 4226

function hotp(keyBuf, counter) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', keyBuf).update(msg).digest();
  const off = h[h.length - 1] & 0x0f;
  const bin = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(bin % 10 ** DIGITS).padStart(DIGITS, '0');
}
const stepFor = (nowMs = Date.now()) => Math.floor(nowMs / 1000 / STEP_SECONDS);
const codeAt = (secretB32, nowMs = Date.now()) => hotp(base32Decode(secretB32), stepFor(nowMs));

// Returns the matching time step, or null. Accepts the previous and next step to tolerate clock drift.
// If lastStep is given, a step that is not newer is rejected, so a code that was already accepted cannot be replayed.
function verify(secretB32, code, { nowMs = Date.now(), window = 1, lastStep = null } = {}) {
  const submitted = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(submitted)) return null;
  const key = base32Decode(secretB32), current = stepFor(nowMs);
  let matched = null;
  for (let w = -window; w <= window; w++) {          // always check every step so timing does not reveal which one matched
    const step = current + w;
    const ok = crypto.timingSafeEqual(Buffer.from(hotp(key, step)), Buffer.from(submitted));
    if (ok && matched === null) matched = step;
  }
  if (matched === null) return null;
  if (lastStep !== null && lastStep !== undefined && matched <= Number(lastStep)) return null;
  return matched;
}

const formatSecret = (s) => s.replace(/(.{4})/g, '$1 ').trim();                // for manual entry: ABCD EFGH ...
function otpauthUrl({ secret, account, issuer }) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`;
}

module.exports = { generateSecret, verify, codeAt, stepFor, base32Encode, base32Decode, formatSecret, otpauthUrl, hotp, STEP_SECONDS };
