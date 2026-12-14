// Where uploaded photos and contracts are kept.
//   FILE_STORAGE=disk (default; main and test instances): files in UPLOAD_DIR, outside the web folder.
//   FILE_STORAGE=database (required on the cloud instance, migration 017): the bytes in the row's file_data column,
//     because a Vercel function's disk is emptied after each request.
// Either way the row keeps the server-chosen name and the SHA-256, which is checked on every read.
const fs = require('fs');
const path = require('path');

const inDatabase = () => process.env.FILE_STORAGE === 'database';

// Vercel refuses request bodies over 4.5 MB before they reach the app, so the cloud instance accepts at most 4 MB
// (the multipart wrapping adds a little). The local instances keep their documented limits.
const CLOUD_MAX = 4 * 1024 * 1024;
const maxBytes = (local) => (process.env.PMS_INSTANCE === 'cloud' ? Math.min(local, CLOUD_MAX) : local);
const mb = (n) => `${Math.round((n / 1048576) * 10) / 10} MB`;

// root: the folder for this kind of file (disk mode). Returns { fileData, cleanup }:
// fileData goes into the INSERT (null on disk); cleanup() removes a written file if the INSERT fails.
async function save(root, stored, data) {
  if (inDatabase()) return { fileData: data, cleanup: () => {} };
  const full = path.join(root, stored);
  await fs.promises.mkdir(root, { recursive: true });
  await fs.promises.writeFile(full, data, { flag: 'wx', mode: 0o640 });
  return { fileData: null, cleanup: () => fs.promises.unlink(full).catch(() => {}) };
}

// The stored bytes, or null if missing. Rows saved in the database are read from it whatever the setting;
// older rows (file_data empty) are read from the folder.
async function read(root, row) {
  if (row.file_data) return row.file_data;
  const full = path.join(root, row.stored_filename);
  if (!full.startsWith(root + path.sep)) return null;
  try { return await fs.promises.readFile(full); } catch { return null; }
}

module.exports = { inDatabase, maxBytes, mb, save, read };
