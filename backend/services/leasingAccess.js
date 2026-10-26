const { propertyFilter } = require('./access');

// Visibility fragments (SQL uses aliases: t = tenants, a = rental_applications, p = properties)
// Tenants see only their own records. Staff/owners/accountants are scoped by property assignment/ownership.
// Administrator is intentionally NOT handled here: tenant/lease data is confidential and routes exclude that role.
function leaseVisibility(user, idx) {
  if (user.role === 'Tenant') return { sql: `t.user_id = $${idx}`, params: [user.id] };
  return propertyFilter(user, idx);
}
function applicationVisibility(user, idx) {
  if (user.role === 'Tenant') return { sql: `a.applicant_user_id = $${idx}`, params: [user.id] };
  return propertyFilter(user, idx);
}
module.exports = { leaseVisibility, applicationVisibility };
