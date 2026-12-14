const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const ROOT = path.resolve(__dirname, '..', '..');
const FILES = { main: '.env', test: '.env.test' };

// Cloud instance (Vercel): there is no settings file; every setting comes from the hosting
// platform's environment variables, and PMS_INSTANCE=cloud is one of them. Read before any file is loaded,
// so a .env on this PC can never switch a local server into cloud mode.
const cloud = process.env.PMS_INSTANCE === 'cloud';

const arg = process.argv.find((a) => a.startsWith('--instance='));
let requested = arg ? arg.slice('--instance='.length) : null;     // null = main (.env)
let file = null;
if (cloud) {
  if (requested !== null) {
    console.error('PMS_INSTANCE=cloud is set in the environment: do not pass --instance as well.');
    process.exit(1);
  }
  requested = 'cloud';
} else {
  if (requested !== null && !FILES[requested]) {
    console.error(`Unknown --instance=${requested}. Use --instance=test, or no option for the main instance.`);
    process.exit(1);
  }
  file = path.join(ROOT, FILES[requested || 'main']);
  if (!fs.existsSync(file)) {
    console.error(`Settings file ${path.basename(file)} is missing.`);
    process.exit(1);
  }
  dotenv.config({ path: file, quiet: true });
}

// Where the settings came from, for messages
const source = file ? path.basename(file) : 'the environment variables';

module.exports = { ROOT, FILES, file, source, requested, cloud };
