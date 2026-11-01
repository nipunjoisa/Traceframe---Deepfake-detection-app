// One-command demo: ensures MongoDB is running, starts the API + client and
// each installed model service (skipping any that are already up), waits for
// their health checks and prints the URLs. Ctrl+C stops what it started.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Read server/.env without exporting it: the services read it themselves, so
// values inherited from this process would otherwise mask later .env edits.
const envFile = path.join(root, 'server', '.env');
const env = { ...process.env, ...(fs.existsSync(envFile) ? dotenv.parse(fs.readFileSync(envFile)) : {}) };
const children = [];

function tcpUp(host, port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    socket.setTimeout(1000, () => (socket.destroy(), resolve(false)));
    socket.once('connect', () => (socket.destroy(), resolve(true)));
    socket.once('error', () => resolve(false));
  });
}

async function httpUp(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok;
  } catch {
    return false;
  }
}

async function waitFor(check, seconds) {
  for (let i = 0; i < seconds * 2; i++) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

function start(name, script) {
  const child = spawn('npm', ['run', script], { cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const prefix = (stream) =>
    stream.on('data', (chunk) => {
      for (const line of String(chunk).split('\n')) if (line.trim()) console.log(`[${name}] ${line}`);
    });
  prefix(child.stdout);
  prefix(child.stderr);
  children.push(child);
}

function stopAll() {
  for (const child of children) {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {}
  }
  process.exit(0);
}
process.on('SIGINT', stopAll);
process.on('SIGTERM', stopAll);

// 1. MongoDB
const mongo = new URL(env.MONGODB_URI || 'mongodb://127.0.0.1:27017/traceframe');
const mongoPort = Number(mongo.port || 27017);
if (!(await tcpUp(mongo.hostname, mongoPort))) {
  console.log('MongoDB is not running; trying `brew services start mongodb-community`…');
  try {
    execFileSync('brew', ['services', 'start', 'mongodb-community'], { stdio: 'inherit' });
  } catch {
    console.error('Could not start MongoDB. Start it yourself (MongoDB 7+ on port 27017) and rerun.');
    process.exit(1);
  }
  if (!(await waitFor(() => tcpUp(mongo.hostname, mongoPort), 30))) {
    console.error('MongoDB did not come up within 30 s.');
    process.exit(1);
  }
}

function layer1Installed() {
  const home = os.homedir();
  const python = env.LAYER1_PYTHON || path.join(home, '.venvs', 'dfd-v2', 'bin', 'python');
  const checkpoint = env.LAYER1_CHECKPOINT || path.join(home, 'dfd-data', 'frozen', 'layer1_v1', 'best.pt');
  return fs.existsSync(python) && fs.existsSync(checkpoint);
}

// 2. Services: [name, npm script, health URL, install marker]
const port = env.PORT || 8000;
const healthOf = (key) => (env[key] ? `${new URL(env[key]).origin}/health` : null);
const services = [
  { name: 'api+client', script: 'dev', health: `http://localhost:${port}/health`, url: 'http://localhost:5173' },
  { name: 'whisper', script: 'whisper', health: healthOf('WHISPER_API_URL'), dir: 'whisper-service' },
  { name: 'aasist', script: 'aasist', health: healthOf('AASIST_API_URL'), dir: 'aasist-service' },
  { name: 'syncnet', script: 'syncnet', health: healthOf('SYNCNET_API_URL'), dir: 'syncnet-service' },
  { name: 'fullscene', script: 'fullscene', health: healthOf('AIGVDET_API_URL'), dir: 'fullscene-service' },
  { name: 'deepfakebench', script: 'deepfakebench', health: healthOf('DEEPFAKEBENCH_API_URL'), dir: 'deepfakebench-service' },
  // Layer 1 runs in the dfd-v2 venv (not a .venv here); `installed` replaces the uvicorn check.
  { name: 'layer1', script: 'layer1', health: healthOf('LAYER1_API_URL'), installed: layer1Installed, notInstalled: 'dfd-v2 venv or frozen checkpoint not found: see services/layer1/README.md', model: true },
];

const summary = [['MongoDB', `${mongo.hostname}:${mongoPort}`, 'running']];
for (const service of services) {
  if (!service.health) {
    summary.push([service.name, '-', 'offline (expected: URL not set in server/.env)']);
    continue;
  }
  if (service.installed && !service.installed()) {
    summary.push([service.name, service.health, service.notInstalled]);
    continue;
  }
  if (service.dir && !fs.existsSync(path.join(root, service.dir, '.venv', 'bin', 'uvicorn'))) {
    summary.push([service.name, service.health, `not installed: see ${service.dir}/README.md`]);
    continue;
  }
  if (await httpUp(service.health)) {
    summary.push([service.name, service.url ?? service.health.replace('/health', ''), 'already running']);
    continue;
  }
  start(service.name, service.script);
  // Model services may download weights on first start.
  const up = await waitFor(() => httpUp(service.health), service.dir || service.model ? 180 : 60);
  summary.push([service.name, service.url ?? service.health.replace('/health', ''), up ? 'started' : 'FAILED to start (see log above)']);
}
if (!(await waitFor(() => httpUp('http://localhost:5173'), 30))) summary.push(['client', 'http://localhost:5173', 'not responding']);

console.log('\nTraceFrame demo');
for (const [name, url, state] of summary) console.log(`  ${name.padEnd(14)} ${url.padEnd(34)} ${state}`);
console.log(`\n  Open http://localhost:5173 · API http://localhost:${port} · run \`npm run preflight\` to check readiness.`);
if (!children.length) {
  console.log('  Everything was already running; nothing to stop.');
  process.exit(0);
}
console.log('  Press Ctrl+C to stop the services started here.\n');
