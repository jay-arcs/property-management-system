// Tiny server-side validator. validate(body, rules) -> { values, errors }
const toId = (s) => { const n = Number(s); return Number.isSafeInteger(n) && n > 0 ? n : null; };

function validate(body, rules) {
  const values = {}, errors = [];
  body = body || {};
  for (const [key, r] of Object.entries(rules)) {
    const label = r.label || key;
    let val = body[key];
    const empty = val === undefined || val === null || String(val).trim() === '';
    if (empty) {
      if (r.required) errors.push(`${label} is required.`);
      values[key] = null;
      continue;
    }
    switch (r.type) {
      case 'text':
        val = String(val).trim();
        if (val.length > (r.max || 255)) errors.push(`${label} must be at most ${r.max || 255} characters.`);
        break;
      case 'enum':
        if (!r.values.includes(val)) errors.push(`${label} must be one of: ${r.values.join(', ')}.`);
        break;
      case 'money':
        if (!/^\d{1,10}(\.\d{1,2})?$/.test(String(val))) errors.push(`${label} must be a valid amount (max 2 decimals).`);
        else val = String(val);
        break;
      case 'int': {
        const n = Number(val);
        if (!Number.isInteger(n) || n < (r.min ?? 0) || n > (r.max ?? 1e9)) errors.push(`${label} must be a whole number between ${r.min ?? 0} and ${r.max ?? 1e9}.`);
        val = n; break;
      }
      case 'date': {
        const sv = String(val);
        const d = new Date(sv + 'T00:00:00Z');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(sv) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== sv) {
          errors.push(`${label} must be a valid date (YYYY-MM-DD).`);
        }
        val = sv; break;
      }
      case 'id':
        if (!toId(val)) errors.push(`${label} is invalid.`); else val = toId(val);
        break;
    }
    values[key] = val;
  }
  return { values, errors };
}

function paging(q) {
  const page = Math.max(1, parseInt(q.page, 10) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(q.limit, 10) || 10));
  return { page, limit, offset: (page - 1) * limit };
}

module.exports = { toId, validate, paging };
