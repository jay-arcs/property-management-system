// Vercel entry point for the cloud instance (PMS_INSTANCE=cloud). vercel.json sends every request here.
// The app is built once per function copy, with the same start-up checks as the local server; if a check
// fails, every request gets 503 and the reasons are in the function logs (nothing is served).
const { createApp, describeStartupError } = require('../backend/app');

let ready = null;
function getApp() {
  if (!ready) {
    ready = createApp().then((r) => r.app).catch((e) => {
      for (const line of describeStartupError(e)) console.error(line);
      ready = null;                              // try again on the next request (e.g. the database was waking up)
      throw e;
    });
  }
  return ready;
}

module.exports = async (req, res) => {
  let app;
  try { app = await getApp(); }
  catch {
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    return res.end(JSON.stringify({ error: 'The service is not available. See the server logs.' }));
  }
  return app(req, res);
};
