// Password policy: min 12 chars, upper, lower, digit, symbol.
function checkPassword(pw) {
  const problems = [];
  if (typeof pw !== 'string' || pw.length < 12) problems.push('at least 12 characters');
  if (!/[a-z]/.test(pw || '')) problems.push('a lowercase letter');
  if (!/[A-Z]/.test(pw || '')) problems.push('an uppercase letter');
  if (!/[0-9]/.test(pw || '')) problems.push('a number');
  if (!/[^A-Za-z0-9]/.test(pw || '')) problems.push('a symbol');
  if (typeof pw === 'string' && pw.length > 128) problems.push('no more than 128 characters');
  return problems;
}
// A new password may not be any of the user's last 5 passwords (the current one included).
const PASSWORD_HISTORY = 5;

module.exports = { checkPassword, PASSWORD_HISTORY };
