// The long-running server: main instance (npm start) and test instance (npm run start:test) on this PC.
// The cloud instance does not use this file: Vercel runs api/index.js instead.
const env = require('./config/env');
const { createApp, describeStartupError } = require('./app');

if (env.cloud) {
  console.error('PMS NOT STARTED: PMS_INSTANCE=cloud runs on Vercel (api/index.js), not with npm start.');
  process.exit(1);
}

createApp().then(({ app, settings, tls, dbCheck }) => {
  const port = settings.instance.port;
  const server = tls.enabled ? require('https').createServer(tls.options, app) : require('http').createServer(app);
  server.listen(port, () => {
    console.log(`PMS (${settings.name} instance, database ${dbCheck.db}) running on ${tls.enabled ? 'https' : 'http'}://localhost:${port}`);
    require('./services/leaseJobs').startLeaseJobs();
  });
}).catch((e) => {
  for (const line of describeStartupError(e)) console.error(line);
  process.exit(1);
});
