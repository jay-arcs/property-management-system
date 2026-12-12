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
