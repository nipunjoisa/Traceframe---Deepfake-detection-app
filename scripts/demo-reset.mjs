// `npm run demo:reset`: empties the local demo data, keeping a backup. It moves everything in server/uploads and an export
// of the jobs and reports to ~/traceframe-backups/<timestamp>/, then clears them from the local database. A report is
// stored inside its job, so the `analyses` collection is all of the jobs and reports data.
// It touches nothing else: not code, weights, server/cache (news or media), .env or any engine setting.
import fs from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const COLLECTION = 'analyses';
const KEEP = new Set(['.gitkeep']);

export const isLocalMongo = (uri) => {
  try {
    return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(uri).hostname);
  } catch {
    return false;
  }
};

// Connects to both address families: the API listens on all interfaces, and "localhost" can be either.
function portOpen(host, port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (open) => { socket.destroy(); resolve(open); };
    socket.setTimeout(1000, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}
export async function portInUse(port) {
  return (await Promise.all(['127.0.0.1', '::1'].map((host) => portOpen(host, port)))).some(Boolean);
}

const timestamp = (date) => date.toISOString().replace(/\.\d+Z$/, '').replaceAll(':', '-');
const megabytes = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;

async function listUploads(dir) {
  const names = await fs.readdir(dir).catch((error) => { if (error.code === 'ENOENT') return []; throw error; });
  const entries = [];
  for (const name of names.filter((n) => !KEEP.has(n))) {
    const stat = await fs.stat(path.join(dir, name));
    entries.push({ name, size: stat.size });
  }
  return entries;
}

// Rename, or copy then delete if the backup folder is on another disk. A file exists in one place or the other.
async function moveEntry(from, to) {
  try {
    await fs.rename(from, to);
  } catch (error) {
    if (error.code !== 'EXDEV') throw error;
    await fs.cp(from, to, { recursive: true, errorOnExist: true, force: false });
    await fs.rm(from, { recursive: true });
  }
}

// Returns { status: 'refused' | 'nothing' | 'cancelled' | 'done', backup?, jobs?, files? }.
export async function runReset({ uri, port, uploadsDir, backupRoot, ask, log = console.log, now = new Date() }) {
  const refuse = (message) => { log(message); return { status: 'refused', message }; };
  const running = `The API is running on port ${port}. Stop it first (Ctrl+C in the terminal running npm run demo), then run npm run demo:reset again. Nothing was changed.`;
  if (await portInUse(port)) return refuse(running);
  if (!isLocalMongo(uri)) return refuse('demo:reset only works on a database on this computer, and MONGODB_URI points somewhere else. Nothing was changed.');

  const connection = mongoose.createConnection(uri, { serverSelectionTimeoutMS: 3000 });
  try {
    await connection.asPromise();
  } catch {
    await connection.close().catch(() => {});
    return refuse('Could not reach MongoDB. Start it (brew services start mongodb-community) and try again. Nothing was changed.');
  }
  try {
    const jobs = connection.collection(COLLECTION);
    const jobCount = await jobs.countDocuments();
    const uploads = await listUploads(uploadsDir);
    const backup = path.join(backupRoot, timestamp(now));

    log(`demo:reset will remove from this computer's demo data:`);
    log(`  - ${jobCount} job(s) and report(s) in database "${connection.name}", collection "${COLLECTION}"`);
    log(`  - ${uploads.length} file(s), ${megabytes(uploads.reduce((sum, e) => sum + e.size, 0))}, from ${uploadsDir}`);
    log(`They are moved first to: ${backup}`);
    log('Not touched: code, weights, the news cache, engine settings.');
    if (!jobCount && !uploads.length) {
      log('There is nothing to remove.');
      return { status: 'nothing' };
    }

    const answer = await ask('Type y to continue, anything else to cancel: ');
    if (String(answer ?? '').trim() !== 'y') {
      log('Cancelled. Nothing was changed.');
      return { status: 'cancelled' };
    }
    // The API could have been started while the question was waiting.
    if (await portInUse(port)) return refuse(running);

    // 1. Export, then read it back. If this fails, nothing has been removed.
    await fs.mkdir(backupRoot, { recursive: true, mode: 0o700 });
    await fs.mkdir(backup, { mode: 0o700 }); // fails rather than mixing with an existing backup
    const exportFile = path.join(backup, `${COLLECTION}.json`);
    const documents = await jobs.find({}).toArray();
    await fs.writeFile(exportFile, mongoose.mongo.BSON.EJSON.stringify(documents, null, 1), { mode: 0o600 });
    const saved = mongoose.mongo.BSON.EJSON.parse(await fs.readFile(exportFile, 'utf8'));
    if (!Array.isArray(saved) || saved.length !== documents.length) throw new Error('the export could not be read back correctly');

    // 2. Move the uploads. On failure the database is left alone, and the files moved so far are in the backup.
    const uploadBackup = path.join(backup, 'uploads');
    await fs.mkdir(uploadBackup, { mode: 0o700 });
    for (const { name } of uploads) await moveEntry(path.join(uploadsDir, name), path.join(uploadBackup, name));

    // 3. Clear only what was exported. A job created since then stays, rather than being lost unsaved.
    const { deletedCount } = await jobs.deleteMany({ _id: { $in: documents.map((d) => d._id) } });
    log(`Done. Cleared ${deletedCount} job(s) and report(s) and moved ${uploads.length} file(s). Backup: ${backup}`);
    return { status: 'done', backup, jobs: deletedCount, files: uploads.length };
  } finally {
    await connection.close();
  }
}

function askOnTerminal(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.once('close', () => resolve('')); // end of input means no
    rl.question(question, (answer) => { resolve(answer); rl.close(); });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Same precedence as the API (dotenv does not override the environment), so this resolves to the API's database.
  const envFile = path.join(root, 'server', '.env');
  const file = existsSync(envFile) ? dotenv.parse(readFileSync(envFile)) : {};
  const setting = (name, fallback) => process.env[name] || file[name] || fallback;
  try {
    const out = await runReset({
      uri: setting('MONGODB_URI', 'mongodb://127.0.0.1:27017/traceframe'),
      port: Number(setting('PORT', 8000)),
      uploadsDir: process.env.DEMO_RESET_UPLOADS_DIR || path.join(root, 'server', 'uploads'),
      backupRoot: path.join(os.homedir(), 'traceframe-backups'),
      ask: askOnTerminal,
    });
    process.exit(out.status === 'refused' ? 1 : 0);
  } catch (error) {
    console.error(`demo:reset stopped: ${error.message}. The database was not cleared unless it says Done above. Anything already moved is in the backup folder.`);
    process.exit(1);
  }
}
