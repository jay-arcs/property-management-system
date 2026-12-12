const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const dotenv = require(path.join(ROOT, 'node_modules', 'dotenv'));
const { setKeys, newSecret } = require('../tools/envfile');

const ENV = path.join(ROOT, '.env'), ORIGINAL = path.join(ROOT, '.env.original');
const stop = (m) => { console.error('STOPPED: ' + m + ' Nothing was changed.'); process.exit(1); };

if (!fs.existsSync(ENV)) stop('.env is missing.');
if (fs.existsSync(ORIGINAL)) stop('.env.original already exists, so this script has already run.');
const text = fs.readFileSync(ENV, 'utf8');
const cur = dotenv.parse(text);
if (cur.DB_NAME !== 'property_mgmt') stop(`.env has DB_NAME=${cur.DB_NAME || '(none)'}, not property_mgmt; it looks already changed.`);

const secret = newSecret();
if (secret === cur.SESSION_SECRET) stop('the new secret equals the old one (should never happen).');
const values = { PMS_INSTANCE: 'test', PORT: '3000', DB_NAME: 'property_mgmt_test', UPLOAD_DIR: './uploads-test',
                 SESSION_COOKIE: 'pms_test.sid', SESSION_SECRET: secret };
const updated = setKeys(text, values);
const check = dotenv.parse(updated);
for (const [k, v] of Object.entries(values)) if (check[k] !== v) stop(`could not set ${k}.`);
for (const k of Object.keys(cur)) if (!(k in values) && check[k] !== cur[k]) stop(`${k} would have changed.`);

fs.copyFileSync(ENV, ORIGINAL, fs.constants.COPYFILE_EXCL);
fs.writeFileSync(ENV, updated);
console.log('Saved the previous settings as .env.original (keep it private; it is ignored by Git).');
console.log('Updated .env: ' + Object.keys(values).join(', ') + ' (new session secret generated).');
console.log(`Unchanged: ${Object.keys(cur).filter((k) => !(k in values)).length} other settings, including the database login and MFA key.`);
