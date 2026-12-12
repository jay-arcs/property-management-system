const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const ROOT = path.resolve(__dirname, '..', '..');
const FILES = { main: '.env', test: '.env.test' };

const arg = process.argv.find((a) => a.startsWith('--instance='));
const requested = arg ? arg.slice('--instance='.length) : null;     // null = main (.env)
if (requested !== null && !FILES[requested]) {
  console.error(`Unknown --instance=${requested}. Use --instance=test, or no option for the main instance.`);
  process.exit(1);
}
const file = path.join(ROOT, FILES[requested || 'main']);
if (!fs.existsSync(file)) {
  console.error(`Settings file ${path.basename(file)} is missing.`);
  process.exit(1);
}
dotenv.config({ path: file, quiet: true });

module.exports = { ROOT, FILES, file, requested };
