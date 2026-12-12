const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { checkPassword } = require('../validators/password');

const SETS = ['abcdefghjkmnpqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789', '!@#$%^&*-_=+'];

function generatePassword() {
  const all = SETS.join('');
  for (;;) {
    const chars = SETS.map((s) => s[crypto.randomInt(s.length)]);
    while (chars.length < 16) chars.push(all[crypto.randomInt(all.length)]);
    for (let i = chars.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
    const pw = chars.join('');
    if (!checkPassword(pw).length) return pw;
  }
}

async function newTempPassword() {
  const password = generatePassword();
  return { password, hash: await bcrypt.hash(password, 12) };
}

module.exports = { generatePassword, newTempPassword };
