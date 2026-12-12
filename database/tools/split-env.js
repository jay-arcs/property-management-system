const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const dotenv = require(path.join(ROOT, 'node_modules', 'dotenv'));
const { setKeys, newSecret } = require('./envfile');

const ENV = path.join(ROOT, '.env'), TEST = path.join(ROOT, '.env.test');
const stop = (m) => { console.error('STOPPED: ' + m + ' Nothing was changed.'); process.exit(1); };

if (!fs.existsSync(ENV)) stop('.env is missing.');
if (fs.existsSync(TEST)) stop('.env.test already exists, so this script has already run.');
const text = fs.readFileSync(ENV, 'utf8');
const cur = dotenv.parse(text);
if (cur.PMS_INSTANCE !== 'test' || cur.DB_NAME !== 'property_mgmt_test') stop('.env is not the old test settings (PMS_INSTANCE=test, DB_NAME=property_mgmt_test).');

function build(values) {
  const out = setKeys(text, values);
  const check = dotenv.parse(out);
  for (const [k, v] of Object.entries(values)) if (check[k] !== v) stop(`could not set ${k}.`);
  for (const k of Object.keys(cur)) if (!(k in values) && check[k] !== cur[k]) stop(`${k} would have changed.`);
  return out;
}

const testText = build({ PORT: '3100' });
const secret = newSecret();
if (secret === cur.SESSION_SECRET) stop('the new secret equals the old one (should never happen).');
const mainValues = { PMS_INSTANCE: 'main', PORT: '3000', DB_NAME: 'property_mgmt', UPLOAD_DIR: './uploads',
                     SESSION_COOKIE: 'haven.sid', SESSION_SECRET: secret, LOGIN_RATE_MAX: '20', MFA_RATE_MAX: '30' };
const mainText = build(mainValues);

fs.writeFileSync(TEST, testText, { flag: 'wx' });
fs.writeFileSync(ENV, mainText);
console.log('Created .env.test: the old test settings, now on port 3100.');
console.log('Updated .env for the main instance: ' + Object.keys(mainValues).join(', ') + ' (new session secret generated).');
console.log(`Unchanged in both: ${Object.keys(cur).filter((k) => !(k in mainValues)).length} other settings, including the database login and MFA key.`);
