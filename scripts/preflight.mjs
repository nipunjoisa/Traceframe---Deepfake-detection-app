// Demo-day preflight: checks every dependency and prints a READY / NOT READY
// table. Run it after `npm run demo` so the model services can be health-checked.
// Exit code 0 when READY, 1 when NOT READY.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import dotenv from 'dotenv';
import { engineStatuses, ENGINE_STATUS } from '../server/src/health.js';

const exec = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(root, 'server', '.env');
const rows = [];
const add = (check, status, detail) => rows.push({ check, status, detail });

function tcpCheck(host, port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

async function httpOk(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok;
  } catch {
    return false;
  }
}

// Node
const nodeMajor = Number(process.versions.node.split('.')[0]);
add('Node.js', nodeMajor >= 20 ? 'OK' : 'FAIL', `v${process.versions.node} (needs 20+)`);

// .env values
if (fs.existsSync(envPath)) {
  dotenv.config({ path: envPath, quiet: true });
  add('server/.env', 'OK', 'found');
} else {
  add('server/.env', 'FAIL', 'missing: cp .env.example server/.env');
}
const env = process.env;
const numeric = (name, { optional = false } = {}) => {
  const value = env[name];
  if (value === undefined || value === '') {
    add(`.env ${name}`, optional ? 'OK' : 'WARN', 'not set (default used)');
  } else {
    add(`.env ${name}`, Number.isFinite(Number(value)) && Number(value) > 0 ? 'OK' : 'FAIL', value);
  }
};
numeric('MAX_UPLOAD_MB');
numeric('ENGINE_TIMEOUT_MS', { optional: true });
add(
  '.env OOD_THRESHOLD',
  !env.OOD_THRESHOLD || Number.isFinite(Number(env.OOD_THRESHOLD)) ? 'OK' : 'FAIL',
  env.OOD_THRESHOLD ? `${env.OOD_THRESHOLD} (ignored: the unseen-content score is reported raw, never interpreted)` : 'empty (expected: the unseen-content score is reported raw, never interpreted)',
);
add(
  '.env GOOGLE_FACTCHECK_API_KEY',
  String(env.GOOGLE_FACTCHECK_API_KEY ?? '').trim() ? 'OK' : 'offline (expected)',
  String(env.GOOGLE_FACTCHECK_API_KEY ?? '').trim() ? 'key present (not called; the panel reports if Google rejects it)' : 'no key (empty or unset): fact-check search is off; GDELT search still works. See README, Google fact-check key',
);

// MongoDB
const mongoUri = env.MONGODB_URI || 'mongodb://127.0.0.1:27017/traceframe';
try {
  const { hostname, port } = new URL(mongoUri);
  const up = await tcpCheck(hostname, Number(port || 27017));
  add('MongoDB', up ? 'OK' : 'FAIL', up ? `${hostname}:${port || 27017}` : `not reachable at ${hostname}:${port || 27017}`);
} catch {
  add('MongoDB', 'FAIL', `invalid MONGODB_URI: ${mongoUri}`);
}

// FFmpeg / FFprobe
for (const tool of ['ffprobe', 'ffmpeg']) {
  try {
    const { stdout } = await exec(tool, ['-version']);
    add(tool, 'OK', stdout.split('\n')[0].slice(0, 60));
  } catch {
    add(tool, 'FAIL', 'not found on PATH (brew install ffmpeg)');
  }
}

// Disk space where uploads are stored
try {
  const stats = fs.statfsSync(path.join(root, 'server', 'uploads'));
  const freeGb = (stats.bavail * stats.bsize) / 1024 ** 3;
  add('Disk space (uploads)', freeGb < 1 ? 'FAIL' : freeGb < 5 ? 'WARN' : 'OK', `${freeGb.toFixed(1)} GB free`);
} catch (error) {
  add('Disk space (uploads)', 'WARN', error.message);
}

// Python service installs
for (const [name, dir, extra] of [
  ['AASIST service install', 'aasist-service', 'third_party/aasist/models/weights/AASIST.pth'],
  ['DeepfakeBench service install', 'deepfakebench-service', null],
  ['SyncNet service install', 'syncnet-service', 'weights/syncnet_v2.model'],
]) {
  const serviceDir = path.join(root, dir);
  if (!fs.existsSync(path.join(serviceDir, 'app.py'))) continue;
  const venv = fs.existsSync(path.join(serviceDir, '.venv', 'bin', 'uvicorn'));
  const weights = !extra || fs.existsSync(path.join(serviceDir, extra));
  add(name, venv && weights ? 'OK' : 'WARN', venv && weights ? '.venv ready' : `not set up: see ${dir}/README.md`);
}

// Layer 1 (frozen layer1_v1): interpreter and checkpoint present, and the checkpoint is the frozen one.
{
  const home = os.homedir();
  const python = env.LAYER1_PYTHON || path.join(home, '.venvs', 'dfd-v2', 'bin', 'python');
  const checkpoint = env.LAYER1_CHECKPOINT || path.join(home, 'dfd-data', 'frozen', 'layer1_v1', 'best.pt');
  const FROZEN = '5b561418cebbc4940febddc1bc2c7786564049b5a04b2be78a1d8bbe617d50c8';
  if (!fs.existsSync(python) || !fs.existsSync(checkpoint)) {
    add('Layer 1 install', env.LAYER1_API_URL ? 'FAIL' : 'offline (expected)', `dfd-v2 venv or frozen checkpoint missing (${python}, ${checkpoint})`);
  } else {
    const digest = crypto.createHash('sha256').update(fs.readFileSync(checkpoint)).digest('hex');
    add('Layer 1 checkpoint SHA-256', digest === FROZEN ? 'OK' : 'FAIL', digest === FROZEN ? `frozen layer1_v1 (${FROZEN.slice(0, 12)}…)` : `MISMATCH: ${digest.slice(0, 12)}… is not the frozen layer1_v1 checkpoint`);
  }
}

// Engines, from the same real health checks the app uses
for (const engine of await engineStatuses(env)) {
  const configured = engine.environment_variable && env[engine.environment_variable];
  let status;
  if (engine.status === ENGINE_STATUS.NOT_CONFIGURED) status = 'no key (expected)';
  else if (engine.status === ENGINE_STATUS.KEY_SET) status = 'OK';
  else if (engine.status === ENGINE_STATUS.LIVE) status = 'OK';
  else if (configured) status = 'FAIL';
  else status = 'offline (expected)';
  add(`Engine ${engine.id}`, status, `${engine.status}: ${engine.detail}`);
}

// Google Gemini (hosted, opt-in per upload). The key is never printed and Google is not called here.
add('Gemini (hosted)', String(env.GEMINI_API_KEY ?? '').trim() ? 'OK' : 'offline (expected)', String(env.GEMINI_API_KEY ?? '').trim() ? `key present, model ${env.GEMINI_MODEL || 'gemini-3.1-pro-preview'}; not called; opt-in per upload` : 'no key: no Gemini checkbox, nothing is sent to Google');

// The app itself (informational: preflight can run before `npm run demo`)
const port = env.PORT || 8000;
add('API', (await httpOk(`http://localhost:${port}/health`)) ? 'OK' : 'WARN', `http://localhost:${port} (npm run demo)`);
add('Client', (await httpOk('http://localhost:5173')) ? 'OK' : 'WARN', 'http://localhost:5173 (npm run demo)');

// Table
const width = (key) => Math.max(key.length, ...rows.map((r) => String(r[key]).length));
const [w1, w2] = [width('check'), width('status')];
console.log(`\n${'CHECK'.padEnd(w1)}  ${'STATUS'.padEnd(w2)}  DETAIL`);
console.log(`${'-'.repeat(w1)}  ${'-'.repeat(w2)}  ${'-'.repeat(40)}`);
for (const r of rows) console.log(`${r.check.padEnd(w1)}  ${r.status.padEnd(w2)}  ${r.detail}`);

// AI headline summary mode (informational): what the running API was started with, and whether its provider answers.
{
  let line = 'AI summary: OFF (start with npm run demo:ai)';
  try {
    const limits = await (await fetch(`http://localhost:${port}/api/v1/limits`, { signal: AbortSignal.timeout(2000) })).json();
    const ns = limits.news_summary;
    if (ns?.enabled) {
      let reachable = 'no';
      if (ns.provider === 'stub') reachable = 'yes';
      else if (ns.provider === 'anthropic') reachable = env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY ? 'yes (key present in the environment; not called)' : 'no (ANTHROPIC_API_KEY not set)';
      else if (ns.provider === 'ollama') {
        const url = env.OLLAMA_URL || 'http://localhost:11434';
        const get = (path) => fetch(`${url}${path}`, { signal: AbortSignal.timeout(2000) }).then((r) => r.json()).catch(() => null);
        const tags = await get('/api/tags');
        const ps = tags ? await get('/api/ps') : null;
        const has = (list) => list?.models?.some((m) => m.name === ns.model || m.model === ns.model);
        reachable = !tags ? 'no (ollama not running: `ollama serve`)' : !has(tags) ? `Ollama is running but model ${ns.model} is not pulled (\`ollama pull ${ns.model}\`)` : has(ps) ? 'yes, model loaded in memory' : 'Ollama is running, model is NOT loaded yet (the first summary will be slow; the API warms it at start-up)';
      }
      line = `AI summary: ON, provider ${ns.provider}, model ${ns.model}, reachable ${reachable}`;
    }
  } catch {}
  console.log(`\n${line}`);
}

// AI analyst summary mode and NVIDIA key (informational; the key's value is never printed).
{
  let line = 'AI analyst summary: OFF (start with npm run demo:ai)';
  try {
    const limits = await (await fetch(`http://localhost:${port}/api/v1/limits`, { signal: AbortSignal.timeout(2000) })).json();
    if (limits.analyst_summary?.enabled) line = `AI analyst summary: ON, provider ${limits.analyst_summary.provider}, model ${limits.analyst_summary.model}${limits.analyst_summary.auto ? ', automatic' : ', on request'}`;
    console.log(line);
    console.log(limits.nvidia_upload ? 'NVIDIA hosted detector: KEY SET in the running API: opt-in per upload (a video is sent only when its box is ticked)' : 'NVIDIA hosted detector: no key in the running API: nothing is uploaded');
  } catch {
    console.log(line);
  }
}

const failures = rows.filter((r) => r.status === 'FAIL');
const warnings = rows.filter((r) => r.status === 'WARN');
console.log(
  `\n${failures.length ? 'NOT READY' : 'READY'}: ${failures.length} failing, ${warnings.length} warning(s)` +
    (failures.length ? ` — fix: ${failures.map((f) => f.check).join(', ')}` : ''),
);
process.exit(failures.length ? 1 : 0);
