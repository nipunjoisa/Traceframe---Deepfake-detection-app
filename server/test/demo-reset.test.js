// demo:reset, against a throwaway database and temporary folders only. The live database and server/uploads are never used:
// the checks below refuse to run if the database name is not this test's own. Skipped if MongoDB is not running.
import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { isLocalMongo, runReset } from '../../scripts/demo-reset.mjs';

const DB = 'traceframe_demo_reset_test';
const uri = `mongodb://127.0.0.1:27017/${DB}`;
const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../scripts/demo-reset.mjs');
let connection, ready = false, dir, uploads, backups, home, cache, port;

const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => resolve(p)); }); });
const silent = () => {};
const jobs = () => connection.collection('analyses');

before(async () => {
  try {
    connection = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 1500 }).asPromise();
    assert.equal(connection.name, DB);
    ready = true;
  } catch { ready = false; }
  port = await freePort();
});

after(async () => {
  if (ready) { await connection.dropDatabase(); await connection.close(); }
});

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tf-reset-'));
  uploads = path.join(dir, 'uploads');
  cache = path.join(dir, 'cache');
  home = path.join(dir, 'home');
  backups = path.join(home, 'traceframe-backups');
  await fs.mkdir(uploads);
  await fs.mkdir(cache);
  await fs.writeFile(path.join(uploads, '.gitkeep'), '');
  await fs.writeFile(path.join(uploads, 'a.mp4'), 'video-a');
  await fs.writeFile(path.join(uploads, 'b.webm'), 'video-b');
  await fs.writeFile(path.join(cache, 'news.json'), 'keep');
  if (ready) {
    await jobs().deleteMany({});
    await jobs().insertMany([
      { status: 'COMPLETED', originalName: 'a.mp4', hashedAt: new Date('2026-11-03T00:00:00Z'), result: { engines: [{ engine_id: 'aasist', outcome: 'DETECTED' }] } },
      { status: 'FAILED', originalName: 'b.webm', error: 'x' },
    ]);
    await connection.collection('other').deleteMany({});
    await connection.collection('other').insertOne({ keep: true });
  }
});

afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }); });

const options = (extra = {}) => ({ uri, port, uploadsDir: uploads, backupRoot: backups, ask: async () => 'y', log: silent, ...extra });
const skip = (t) => { if (!ready) { t.skip('MongoDB is not running'); return true; } return false; };
const unchanged = async () => {
  assert.equal(await jobs().countDocuments(), 2);
  assert.deepEqual((await fs.readdir(uploads)).sort(), ['.gitkeep', 'a.mp4', 'b.webm']);
  assert.equal(await fs.stat(backups).then(() => true, () => false), false);
};

test('y: everything is moved and exported first, then cleared; nothing else is touched', async (t) => {
  if (skip(t)) return;
  const lines = [];
  const out = await runReset(options({ log: (l) => lines.push(l), now: new Date('2026-11-03T12:30:45.123Z') }));
  assert.equal(out.status, 'done');
  assert.equal(out.backup, path.join(backups, '2026-11-03T12-30-45'));
  assert.equal(out.jobs, 2);
  assert.equal(out.files, 2);

  assert.equal(await jobs().countDocuments(), 0);
  assert.deepEqual(await fs.readdir(uploads), ['.gitkeep']);
  assert.deepEqual((await fs.readdir(path.join(out.backup, 'uploads'))).sort(), ['a.mp4', 'b.webm']);
  assert.equal(await fs.readFile(path.join(out.backup, 'uploads', 'a.mp4'), 'utf8'), 'video-a');

  const exported = mongoose.mongo.BSON.EJSON.parse(await fs.readFile(path.join(out.backup, 'analyses.json'), 'utf8'));
  assert.equal(exported.length, 2);
  assert.equal(exported[0].result.engines[0].outcome, 'DETECTED');
  assert.ok(exported[0].hashedAt instanceof Date, 'types survive, so the export can be restored');
  assert.ok(exported[0]._id, 'ids survive');

  assert.equal(await connection.collection('other').countDocuments(), 1, 'other collections stay');
  assert.equal(await fs.readFile(path.join(cache, 'news.json'), 'utf8'), 'keep');
  const said = lines.join('\n');
  assert.match(said, /2 job\(s\)/);
  assert.match(said, /2 file\(s\)/);
  assert.match(said, /Not touched/);
});

test('it prints what it will remove before asking', async (t) => {
  if (skip(t)) return;
  const lines = [];
  let seenAtAsk = '';
  await runReset(options({ log: (l) => lines.push(l), ask: async () => { seenAtAsk = lines.join('\n'); return 'n'; } }));
  assert.match(seenAtAsk, /2 job\(s\) and report\(s\) in database "traceframe_demo_reset_test"/);
  assert.match(seenAtAsk, /2 file\(s\)/);
  assert.match(seenAtAsk, /traceframe-backups/);
});

for (const answer of ['n', '', 'yes', 'Y', 'y please', null, undefined]) {
  test(`anything but y cancels and changes nothing: ${JSON.stringify(answer)}`, async (t) => {
    if (skip(t)) return;
    const out = await runReset(options({ ask: async () => answer }));
    assert.equal(out.status, 'cancelled');
    await unchanged();
  });
}

test('the API port in use: a plain refusal before asking, nothing changed', async (t) => {
  if (skip(t)) return;
  const server = net.createServer();
  await new Promise((r) => server.listen(0, r));
  let asked = false;
  try {
    const out = await runReset(options({ port: server.address().port, ask: async () => { asked = true; return 'y'; } }));
    assert.equal(out.status, 'refused');
    assert.match(out.message, /API is running on port \d+\. Stop it first/);
    assert.equal(asked, false);
    await unchanged();
  } finally { server.close(); }
});

test('the API started while the question was waiting: refused, nothing changed', async (t) => {
  if (skip(t)) return;
  const server = net.createServer();
  try {
    const out = await runReset(options({ ask: async () => { await new Promise((r) => server.listen(port, r)); return 'y'; } }));
    assert.equal(out.status, 'refused');
    await unchanged();
  } finally { server.close(); }
});

test('a database on another machine is refused', async () => {
  assert.equal(isLocalMongo('mongodb://127.0.0.1:27017/x'), true);
  assert.equal(isLocalMongo('mongodb://localhost/x'), true);
  assert.equal(isLocalMongo('mongodb+srv://user:pw@cluster.example.net/x'), false);
  assert.equal(isLocalMongo('not a uri'), false);
  const out = await runReset(options({ uri: 'mongodb://db.example.net:27017/x', ask: async () => assert.fail('must not ask') }));
  assert.equal(out.status, 'refused');
});

test('if the backup cannot be written, nothing is removed', async (t) => {
  if (skip(t)) return;
  await fs.mkdir(home, { recursive: true });
  await fs.writeFile(backups, 'a file where the backup folder should go');
  await assert.rejects(runReset(options()));
  assert.equal(await jobs().countDocuments(), 2);
  assert.deepEqual((await fs.readdir(uploads)).sort(), ['.gitkeep', 'a.mp4', 'b.webm']);
});

test('if moving uploads fails, the database is not cleared', async (t) => {
  if (skip(t)) return;
  const now = new Date('2026-11-03T01:00:00Z');
  await fs.mkdir(path.join(backups), { recursive: true });
  await assert.rejects(runReset(options({ now, uploadsDir: uploads, ask: async () => { await fs.rm(path.join(uploads, 'a.mp4')); return 'y'; } })));
  assert.equal(await jobs().countDocuments(), 2);
});

test('an existing backup folder is never mixed into', async (t) => {
  if (skip(t)) return;
  const now = new Date('2026-11-03T02:00:00Z');
  await fs.mkdir(path.join(backups, '2026-11-03T02-00-00'), { recursive: true });
  await assert.rejects(runReset(options({ now })));
  assert.equal(await jobs().countDocuments(), 2);
});

test('nothing to remove: says so and does not ask', async (t) => {
  if (skip(t)) return;
  await jobs().deleteMany({});
  await fs.rm(path.join(uploads, 'a.mp4'));
  await fs.rm(path.join(uploads, 'b.webm'));
  const out = await runReset(options({ ask: async () => assert.fail('must not ask') }));
  assert.equal(out.status, 'nothing');
});

// The real command, as a user runs it, with HOME and every path pointed at temporary places.
function runCli(input, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script], { env: { PATH: process.env.PATH, HOME: home, MONGODB_URI: uri, PORT: String(port), DEMO_RESET_UPLOADS_DIR: uploads, ...env } });
    let output = '';
    child.stdout.on('data', (d) => { output += d; });
    child.stderr.on('data', (d) => { output += d; });
    child.on('close', (code) => resolve({ code, output }));
    if (input === null) child.stdin.end(); else child.stdin.end(input);
  });
}

test('command: typed y does the reset', async (t) => {
  if (skip(t)) return;
  const { code, output } = await runCli('y\n');
  assert.equal(code, 0, output);
  assert.match(output, /Type y to continue/);
  assert.match(output, /Done\./);
  assert.equal(await jobs().countDocuments(), 0);
  assert.deepEqual(await fs.readdir(uploads), ['.gitkeep']);
  assert.equal((await fs.readdir(backups)).length, 1);
});

test('command: n, or no input at all, changes nothing', async (t) => {
  if (skip(t)) return;
  for (const input of ['n\n', null]) {
    const { code, output } = await runCli(input);
    assert.equal(code, 0, output);
    assert.match(output, /Cancelled/);
    await unchanged();
  }
});

test('command: the API port in use exits 1 with the plain message', async (t) => {
  if (skip(t)) return;
  const server = net.createServer();
  await new Promise((r) => server.listen(0, r));
  try {
    const { code, output } = await runCli('y\n', { PORT: String(server.address().port) });
    assert.equal(code, 1);
    assert.match(output, /Stop it first/);
    await unchanged();
  } finally { server.close(); }
});
