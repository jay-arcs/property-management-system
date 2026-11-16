// Single-use recovery codes. Codes look like "K7QX2-M9PRA" (about 50 bits of randomness).
// Only a salted, memory-hard scrypt hash is stored; the readable codes are shown to the user exactly once.
const crypto = require('crypto');
const { promisify } = require('util');
const scrypt = promisify(crypto.scrypt);

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';        // no I, L, O, 0 or 1, which are easy to misread
const CODE_LENGTH = 10;
const SCRYPT = { N: 16384, r: 8, p: 1 };

function generateCode() {
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) s += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return `${s.slice(0, 5)}-${s.slice(5)}`;
}
const generateSet = (count = 10) => Array.from({ length: count }, generateCode);
const normalize = (input) => String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

async function hashCode(code) {
  const salt = crypto.randomBytes(16);
  const dk = await scrypt(normalize(code), salt, 32, SCRYPT);
  return `s1$${salt.toString('base64')}$${dk.toString('base64')}`;
}
async function verifyCode(code, stored) {
  const norm = normalize(code);
  if (norm.length !== CODE_LENGTH) return false;
  const [version, salt, hash] = String(stored).split('$');
  if (version !== 's1' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const dk = await scrypt(norm, Buffer.from(salt, 'base64'), expected.length, SCRYPT);
  return crypto.timingSafeEqual(dk, expected);
}

module.exports = { generateSet, hashCode, verifyCode, normalize };
