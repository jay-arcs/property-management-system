// Loads exactly ONE settings file, chosen by the command line, so values from two environments are never mixed:
//   node backend/server.js                   -> .env       (instance named inside it: PMS_INSTANCE=test)
//   node backend/server.js --instance=demo   -> .env.demo  (PMS_INSTANCE=demo)
// The file is found from the project folder, not from the current folder. Values already set in the shell
// (for example the raised test limits) are kept, as before. The startup guard (config/instance.js) then checks
// that the settings and the real database agree before anything touches the database.
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const ROOT = path.resolve(__dirname, '..', '..');
const FILES = { test: '.env', demo: '.env.demo' };

const arg = process.argv.find((a) => a.startsWith('--instance='));
const requested = arg ? arg.slice('--instance='.length) : null;     // null = the default file (.env)
if (requested !== null && !FILES[requested]) {
  console.error(`Unknown --instance=${requested}. Use --instance=demo, or no option for the test instance.`);
  process.exit(1);
}
const file = path.join(ROOT, FILES[requested || 'test']);
if (!fs.existsSync(file)) {
  console.error(`Settings file ${path.basename(file)} is missing.`);
  process.exit(1);
}
dotenv.config({ path: file, quiet: true });                 // runs once: Node caches this module

module.exports = { ROOT, FILES, file, requested };
