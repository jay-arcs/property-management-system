const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ROOT } = require('../config/env');

const OUTBOX = path.join(ROOT, 'mail-outbox-test');
let transport = null;

const mode = () => (process.env.EMAIL_MODE === 'outbox' ? 'outbox' : 'gmail');

// Problems that stop the server from starting; warnings only print.
function checkConfig() {
  const errors = [], warnings = [];
  if (mode() === 'outbox') {
    if (process.env.PMS_INSTANCE !== 'test') errors.push('EMAIL_MODE=outbox is allowed only on the test instance.');
  } else if (!process.env.EMAIL_USER || !process.env.EMAIL_APP_PASSWORD) {
    warnings.push('EMAIL_USER or EMAIL_APP_PASSWORD is missing: creating users, resetting passwords and approving registrations will fail until they are set.');
  }
  return { errors, warnings };
}

function gmail() {
  if (!process.env.EMAIL_USER || !process.env.EMAIL_APP_PASSWORD) throw Object.assign(new Error('Email is not set up.'), { code: 'ENOCONFIG' });
  if (!transport) {
    const nodemailer = require('nodemailer');
    transport = nodemailer.createTransport({
      service: 'gmail',
      auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_APP_PASSWORD },
      connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000,
    });
  }
  return transport;
}

async function sendMail({ to, subject, text }) {
  if (mode() === 'outbox') {
    if (process.env.PMS_INSTANCE !== 'test') throw Object.assign(new Error('Outbox mode is test-only.'), { code: 'EOUTBOX' });
    fs.mkdirSync(OUTBOX, { recursive: true });
    const file = path.join(OUTBOX, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}.json`);
    fs.writeFileSync(file, JSON.stringify({ to, subject, text, sentAt: new Date().toISOString() }), { mode: 0o600 });
    return;
  }
  const name = (process.env.EMAIL_FROM_NAME || 'Haven').replace(/["\r\n]/g, '');
  await gmail().sendMail({ from: `"${name}" <${process.env.EMAIL_USER}>`, to, subject, text });
}

// Checks the Gmail login without sending anything (outbox mode: nothing to check).
async function verify() {
  if (mode() === 'outbox') return;
  await gmail().verify();
}

const REASONS = {
  created: 'An account was created for you in Haven, the property rental and management system.',
  reset: 'An administrator reset your Haven password.',
  approved: 'Your tenant registration for Haven was approved and your account was created.',
};

function sendTempPassword({ to, fullName, password, reason }) {
  const url = process.env.APP_URL || `${process.env.HTTPS_CERT ? 'https' : 'http'}://localhost:${process.env.PORT || 3000}`;
  const text = [
    `Hello ${fullName},`,
    '',
    REASONS[reason],
    '',
    `Sign-in email: ${to}`,
    `Temporary password: ${password}`,
    '',
    `Sign in at ${url}. You will be asked to choose a new password, then to set up an authenticator app.`,
    'The temporary password works only until you change it.',
    '',
    'If you did not expect this email, contact the Haven administrator.',
  ].join('\n');
  return sendMail({ to, subject: 'Your Haven temporary password', text });
}

module.exports = { checkConfig, sendMail, sendTempPassword, verify, mode, OUTBOX };
