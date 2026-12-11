// Phase 5, D1 (step 10): create .env.demo for the DEMO environment. Run once by the owner:
//   node database/demo/make-env-demo.js
// Copies .env and changes ONLY: PMS_INSTANCE=demo, PORT=3100, DB_NAME=property_mgmt_demo, UPLOAD_DIR=./uploads-demo,
// SESSION_COOKIE=pms_demo.sid, and a NEW SESSION_SECRET (different from the test one). The database login and the
// MFA_ENCRYPTION_KEY stay the same: the demo accounts are copies with the same IDs, so their authenticator secrets
// decrypt with the same key. Refuses if .env.demo already exists. Prints key names only, never a value.
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const dotenv = require(path.join(ROOT, 'node_modules', 'dotenv'));
const { setKeys, newSecret } = require('../tools/envfile');

const ENV = path.join(ROOT, '.env'), DEMO = path.join(ROOT, '.env.demo');
const stop = (m) => { console.error('STOPPED: ' + m + ' Nothing was written.'); process.exit(1); };

if (!fs.existsSync(ENV)) stop('.env is missing.');
if (fs.existsSync(DEMO)) stop('.env.demo already exists.');
const text = fs.readFileSync(ENV, 'utf8');
const base = dotenv.parse(text);
for (const k of ['DB_USER', 'DB_PASSWORD', 'MFA_ENCRYPTION_KEY']) if (!base[k]) stop(`${k} is missing in .env.`);

const others = [base.SESSION_SECRET];
try { others.push(dotenv.parse(fs.readFileSync(path.join(ROOT, '.env.original'))).SESSION_SECRET); } catch {}
const secret = newSecret();
if (others.includes(secret)) stop('the new secret equals an existing one (should never happen).');

const values = { PMS_INSTANCE: 'demo', PORT: '3100', DB_NAME: 'property_mgmt_demo', UPLOAD_DIR: './uploads-demo',
                 SESSION_COOKIE: 'pms_demo.sid', SESSION_SECRET: secret };
const out = setKeys(text, values);
const check = dotenv.parse(out);
for (const [k, v] of Object.entries(values)) if (check[k] !== v) stop(`could not set ${k}.`);
if (check.MFA_ENCRYPTION_KEY !== base.MFA_ENCRYPTION_KEY) stop('the MFA key would differ.');

fs.writeFileSync(DEMO, out, { flag: 'wx', mode: 0o600 });
console.log('Created .env.demo (ignored by Git): ' + Object.keys(values).join(', ') + ' set; new session secret generated.');
console.log('Copied unchanged from .env: database login, MFA_ENCRYPTION_KEY and the other settings.');
