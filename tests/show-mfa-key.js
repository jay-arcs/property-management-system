// Shows ONE account's MFA setup key on this screen, so the owner can add a test-enrolled account to an authenticator app.
// It reads tests/.mfa-secrets.json (never committed) and writes nothing. No password and no server are needed.
//
//   node tests/show-mfa-key.js --list                       which accounts have a saved key (emails only, no secrets)
//   node tests/show-mfa-key.js manager@demo.test            setup key + QR code for one account
//   node tests/show-mfa-key.js manager@demo.test --recovery also its 10 recovery codes (for the password-manager backup)
//
// Do not paste the output anywhere (chat, tickets, screenshots). Clear the screen (cls) when done.
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const totp = require('../backend/services/totp');

const CACHE = path.join(__dirname, '.mfa-secrets.json');
let cache;
try { cache = JSON.parse(fs.readFileSync(CACHE, 'utf8')); }
catch { console.error('No saved MFA keys yet (tests/.mfa-secrets.json is missing). Run the tests with MFA_REQUIRED=true first.'); process.exit(1); }

const args = process.argv.slice(2);
if (args[0] === '--list') {
  const emails = Object.keys(cache).filter((e) => cache[e].secret).sort();
  console.log(`${emails.length} account(s) with a saved key:`);
  for (const e of emails) console.log('  ' + e);
  process.exit(0);
}
const email = (args.find((a) => !a.startsWith('--')) || '').toLowerCase();
if (!email) { console.error('Usage: node tests/show-mfa-key.js <email> [--recovery]   or   --list'); process.exit(1); }
const entry = cache[email];
if (!entry || !entry.secret) { console.error(`No saved key for ${email}. Use --list to see which accounts have one.`); process.exit(1); }

(async () => {
  const issuer = process.env.MFA_ISSUER || 'Haven';
  const url = totp.otpauthUrl({ secret: entry.secret, account: email, issuer });
  console.log(`\nMFA setup for ${email}  (issuer: ${issuer})`);
  console.log('Scan this QR code with the authenticator app:\n');
  console.log(await QRCode.toString(url, { type: 'terminal', small: true }));
  console.log('Or type this setup key (time-based, 6 digits, 30 seconds):');
  console.log('  ' + totp.formatSecret(entry.secret) + '\n');
  if (args.includes('--recovery')) {
    const codes = entry.recoveryCodes || [];
    console.log(codes.length ? 'Recovery codes as issued at enrollment (each works once; any already used no longer work):' : 'No recovery codes saved for this account.');
    for (const c of codes) console.log('  ' + c);
    console.log('');
  }
  console.log('Do not paste or screenshot this output. Clear the screen (cls) when done.');
})();
