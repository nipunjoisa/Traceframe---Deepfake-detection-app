// Importing server/src/index.js must not touch the database, mark any job FAILED, create folders or listen.
// (Once it did: a test that imported it ran the startup job recovery against the live database.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('importing index.js neither connects to MongoDB, nor runs job recovery, nor listens', async () => {
  // An address nothing listens on: any attempt to connect or to run recovery would hang or fail loudly.
  const script = `
    import mongoose from 'mongoose';
    const touched = [];
    const origConnect = mongoose.connect.bind(mongoose);
    mongoose.connect = (...a) => { touched.push('connect'); return origConnect(...a); };
    const m = await import('./src/index.js');
    console.log(JSON.stringify({ touched, readyState: mongoose.connection.readyState, app: typeof m.app, start: typeof m.start, queued: mongoose.connection.collections ? Object.keys(mongoose.connection.collections).length : 0 }));
    process.exit(0);
  `;
  const { stdout, stderr } = await run('node', ['--input-type=module', '-e', script], {
    cwd: serverDir, timeout: 20000,
    env: { ...process.env, MONGODB_URI: 'mongodb://127.0.0.1:1/never_connected', PORT: '8099' },
  });
  const out = JSON.parse(stdout.trim().split('\n').pop());
  assert.deepEqual(out.touched, []);
  assert.equal(out.readyState, 0, 'mongoose is disconnected');
  assert.equal(out.app, 'function'); // an express app
  assert.equal(out.start, 'function');
  assert.doesNotMatch(stdout + stderr, /listening on|Marked \d+ interrupted/);
});

test('importing it does not create the uploads folder either', async () => {
  // A copy of the server in a temp tree (workspace dependencies live in the repo-root node_modules).
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'import-safety-'));
  const copy = path.join(dir, 'server');
  await fs.mkdir(copy, { recursive: true });
  await fs.cp(path.join(serverDir, 'src'), path.join(copy, 'src'), { recursive: true });
  await fs.writeFile(path.join(copy, 'package.json'), JSON.stringify({ type: 'module' }));
  await fs.symlink(path.join(serverDir, '..', 'node_modules'), path.join(dir, 'node_modules'));
  await run('node', ['--input-type=module', '-e', "await import('./src/index.js'); process.exit(0)"], { cwd: copy, timeout: 20000, env: { ...process.env, MONGODB_URI: 'mongodb://127.0.0.1:1/never_connected' } });
  await assert.rejects(fs.stat(path.join(copy, 'uploads')), { code: 'ENOENT' });
});
