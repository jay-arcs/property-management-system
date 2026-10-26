function notFound(req, res) {
  if (req.originalUrl.startsWith('/api/')) return res.status(404).json({ error: 'Not found.' });
  res.status(404).send('Page not found.');
}

// Never leak stack traces or SQL details to the client.
function errorHandler(err, req, res, next) {
  console.error(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl} - [${err.code || '-'}]`, err.message);
  if (res.headersSent) return next(err);
  // Map common PostgreSQL errors to safe messages
  if (err.code === '23505') return res.status(409).json({ error: 'That record already exists.' });
  if (err.code === '23503') return res.status(409).json({ error: 'This record is linked to other records or references something that does not exist.' });
  if (err.code === '23P01') return res.status(409).json({ error: 'That conflicts with an existing record (for example an overlapping active lease).' });
  if (err.code === '23514' || err.code === '22P02') return res.status(400).json({ error: 'Some values are not valid.' });
  if (err.code === 'P0001') return res.status(409).json({ error: err.message }); // our own trigger rules (curated text)
  res.status(err.status || 500).json({ error: err.status ? err.message : 'Something went wrong on the server.' });
}

module.exports = { notFound, errorHandler };
