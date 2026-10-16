function validDate(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
}
function searchInput(query, today) {
  const values = {};
  for (const field of ['from','to','date']) {
    if (query[field] !== undefined && typeof query[field] !== 'string') return { error:'Choose one origin, destination and departure date.', from:'',to:'',date:'' };
    values[field] = (query[field] || '').trim();
  }
  values.from = values.from.toUpperCase();values.to = values.to.toUpperCase();
  let error = null;
  if ([values.from,values.to].some(code => code && !/^[A-Z0-9]{3,8}$/.test(code))) error = 'Enter a valid airport code.';
  else if (values.from && values.from === values.to) error = 'Origin and destination must be different.';
  else if (values.date && !validDate(values.date)) error = 'Enter a valid departure date.';
  else if (values.date && values.date < today) error = 'Choose today or a future departure date.';
  return { ...values, error };
}
module.exports = { searchInput };

function validEmail(value) {
  if (typeof value !== 'string' || value.length > 254) return false;
  const parts = value.split('@');
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (!local || local.length > 64 || local.startsWith('.') || local.endsWith('.') || local.includes('..') || !/^[A-Za-z0-9.!#$%&'*+/=?^_{|}~-]+$/.test(local)) return false;
  const labels = domain.split('.');
  return labels.length >= 2 && labels.every(label => /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label));
}
module.exports.validEmail = validEmail;
