import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { engineStatuses, ENGINE_STATUS, healthUrl } from '../src/health.js';

test('health URL is derived from the adapter endpoint', () => {
  assert.equal(healthUrl('http://127.0.0.1:9000/transcribe'), 'http://127.0.0.1:9000/health');
});

test('engine statuses come from real health checks', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(req.url === '/health' ? 200 : 404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', model: 'test-model' }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const statuses = await engineStatuses({
      WHISPER_API_URL: `http://127.0.0.1:${port}/transcribe`,
      AASIST_API_URL: 'http://127.0.0.1:9/score',
    });
    const byId = Object.fromEntries(statuses.map((s) => [s.id, s]));
    assert.equal(byId['context.semantic.whisper'].status, ENGINE_STATUS.LIVE);
    assert.equal(byId['context.semantic.whisper'].detail, 'test-model');
    assert.equal(byId['audio.frequency.aasist'].status, ENGINE_STATUS.OFFLINE);
    assert.equal(byId['face.spatial.deepfakebench'].status, ENGINE_STATUS.OFFLINE);
    assert.equal(byId['face.spatial.layer1'].status, ENGINE_STATUS.OFFLINE); // LAYER1_API_URL not set in this test
    // Built-in engines are Live when their tools are on PATH, Offline (with the missing tool named) otherwise.
    assert.ok([ENGINE_STATUS.LIVE, ENGINE_STATUS.OFFLINE].includes(byId['provenance.semantic.c2pa'].status));
    assert.match(byId['provenance.semantic.c2pa'].detail, /c2patool/);
    assert.equal(byId['av.temporal.syncnet'].status, ENGINE_STATUS.OFFLINE); // now a real engine; URL not set in this test
  } finally {
    server.close();
  }
});
