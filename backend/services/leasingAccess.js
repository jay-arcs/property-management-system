const { propertyFilter } = require('./access');

function leaseVisibility(user, idx) {
  if (user.role === 'Tenant') return { sql: `t.user_id = $${idx}`, params: [user.id] };
  return propertyFilter(user, idx);
}
function applicationVisibility(user, idx) {
  if (user.role === 'Tenant') return { sql: `a.applicant_user_id = $${idx}`, params: [user.id] };
  return propertyFilter(user, idx);
}
module.exports = { leaseVisibility, applicationVisibility };
