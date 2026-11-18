const { make } = require('./mfaFlow');

module.exports = make({
  repo: require('./mfaRepo'),
  totp: require('./totp'),
  mfaCrypto: require('./mfaCrypto'),
  recovery: require('./recoveryCodes'),
  issuer: process.env.MFA_ISSUER || 'Haven',
  required: process.env.MFA_REQUIRED !== 'false',                                
  pendingMs: Number(process.env.MFA_PENDING_SECONDS || 300) * 1000,                 
});
