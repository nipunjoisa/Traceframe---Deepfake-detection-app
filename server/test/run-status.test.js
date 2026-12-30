import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import PDFDocument from 'pdfkit';
import { runEngines } from '../src/analyzer.js';
import { buildReport } from '../src/normalize.js';

test('runEngines records wall-clock time per engine, including failures and timeouts', async () => {
  const tasks = [
    { name: 'deepfakebench', domain: 'face', technique: 'face_manipulation', run: async () => { await new Promise((r) => setTimeout(r, 60)); return { engine_id: 'deepfakebench', execution_status: 'COMPLETED', response: { outcome: 'NOT_DETECTED' } }; } },
    { name: 'aasist', domain: 'audio', technique: 'synthetic_speech', run: async () => { throw new Error('boom'); } },
    { name: 'syncnet', domain: 'cross_modal', technique: 'av_synchrony', timeoutMs: 50, run: () => new Promise(() => {}) },
  ];
  const results = await runEngines(tasks);
  assert.equal(results.length, 3);
  assert.ok(results[0].duration_ms >= 55, `ran ${results[0].duration_ms} ms`);
  assert.equal(results[1].execution_status, 'FAILED');
  assert.ok(Number.isInteger(results[1].duration_ms));
  assert.equal(results[2].execution_status, 'FAILED');
  assert.ok(results[2].duration_ms >= 45 && results[2].duration_ms < 2000);
});

test('findings expose what actually happened: execution status and duration', () => {
  const report = buildReport({
    engines: [
      { engine_id: 'deepfakebench', execution_status: 'COMPLETED', duration_ms: 4200, response: { outcome: 'NOT_DETECTED' } },
      { engine_id: 'aasist', execution_status: 'FAILED', duration_ms: 60001, finding: 'timed out' },
      { engine_id: 'syncnet', execution_status: 'UNAVAILABLE', duration_ms: 0 },
    ],
  });
  const byId = Object.fromEntries(report.findings.map((f) => [f.engine_id, f]));
  assert.deepEqual(byId['face.spatial.deepfakebench'].execution, { status: 'COMPLETED', duration_ms: 4200 });
  assert.deepEqual(byId['audio.frequency.aasist'].execution, { status: 'FAILED', duration_ms: 60001 });
  assert.equal(byId['av.temporal.syncnet'].execution.status, 'UNAVAILABLE');
  assert.equal(byId['audio.frequency.aasist'].outcome, 'INCONCLUSIVE');
});

test('the server PDF carries Layer 1 warnings, limitations and the raw-score label', async () => {
  const { renderPdf } = await import('../src/report.js');
  const { toAdapterResponse, LAYER1_FROZEN } = await import('../src/layer1.js');
  const response = toAdapterResponse({
    schema_version: 'layer1.infer/2', provenance: { ffmpeg: 'ffmpeg version 7.1.1', libx264: 'core 164 r3204 373697b' }, checkpoint_sha256: LAYER1_FROZEN.checkpoint_sha256, calibrated: true, device: 'cpu', recipe: 'r2',
    results: [{ status: 'ok', decision: 'real', logit: -1, p_fake: 0.2, confidence: 0.8, threshold_logit: 1.963, temperature: 1.354, ood_score: 900, model_version: 'm', warnings: [] }],
  });
  const report = buildReport({ engines: [{ engine_id: 'layer1_clip', execution_status: 'COMPLETED', duration_ms: 900, response }] });
  // PDF streams are compressed, so record every string handed to the PDF writer instead.
  const written = [];
  const originalText = PDFDocument.prototype.text;
  PDFDocument.prototype.text = function (value, ...rest) { written.push(String(value)); return originalText.call(this, value, ...rest); };
  const chunks = [];
  await new Promise((resolve) => {
    const stream = new PassThrough();
    stream.on('data', (c) => chunks.push(c)).on('end', resolve);
    renderPdf(report, stream);
  });
  PDFDocument.prototype.text = originalText;
  const pdf = Buffer.concat(chunks);
  assert.ok(pdf.length > 1000 && pdf.subarray(0, 4).toString() === '%PDF');
  const text = written.join('\n');
  assert.match(text, /WARNING: Scores may shift by ~0\.39 logit/);
  // Calibration is not reported anywhere (owner decision, 24 Nov 2026): not in the PDF text, not in the report JSON.
  assert.doesNotMatch(text, /calibrat/i);
  assert.doesNotMatch(JSON.stringify(report), /calibrat/i);
  assert.match(text, /LIMITATIONS OF THIS ENGINE/);
  assert.match(text, /weak evidence/);
  assert.match(text, /0\.483/);
  // The unseen-content score and media diagnostics were removed from the report on the owner's instruction (24 Nov 2026).
  assert.doesNotMatch(text, /RAW SCORE ONLY, NOT INTERPRETED|Open-set status|Media diagnostics/);
  assert.doesNotMatch(text, /YET TO BE FINISHED/);
  const finding = report.findings[0];
  assert.match(finding.warnings[0], /Scores may shift by ~0\.39 logit/);
  assert.ok(finding.limitations.length >= 5);
  assert.match(finding.raw_score_label, /temperature scaling/);
});
