// Loaded into the web server by run-server.js (node -r). When the keeper stops or is ended
// (Ctrl+C, schtasks /end), the IPC channel closes and the server stops too, instead of running on unseen.
if (process.channel) {
  process.on('disconnect', () => process.exit(0));
  process.channel.unref();   // the channel alone must not keep the process alive
}
