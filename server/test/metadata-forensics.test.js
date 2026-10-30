import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateMetadata, METADATA_FORENSICS_LIMITATIONS } from '../src/metadata-forensics.js';
import { buildReport, normalizeFinding } from '../src/normalize.js';

// A file shaped like a direct phone capture: camera tags, creation time, non-round duration, no software strings.
const camera = () => ({
  probe: {
    format: { format_name: 'mov,mp4', duration: '7.431000', bit_rate: '9000000', tags: { 'com.apple.quicktime.make': 'Acme', 'com.apple.quicktime.model': 'Phone 1', creation_time: '2026-03-02T10:11:12.000000Z' } },
    streams: [
      { codec_type: 'video', codec_name: 'h264', profile: 'High', width: 1920, height: 1080, pix_fmt: 'yuv420p', avg_frame_rate: '30/1', r_frame_rate: '30/1', duration: '7.43', tags: {} },
      { codec_type: 'audio', codec_name: 'aac', sample_rate: '48000', channels: 2, duration: '7.43', tags: {} },
    ],
  },
  exif: {},
  signature: null,
});

const asRaw = (response) => ({ engine_id: 'metadata_forensics', execution_status: 'COMPLETED', response });

test('a capture-like file with no anomalies is NOT_DETECTED, and says that is not authenticity', () => {
  const result = evaluateMetadata(camera());
  assert.equal(result.outcome, 'NOT_DETECTED');
  assert.deepEqual(result.anomalies, []);
  assert.match(result.finding, /not evidence of authenticity/);
  assert.ok(result.evidence.some((e) => e.metric === 'observed resolution' && e.value === '1920x1080'));
});

test('anomalies make the result INCONCLUSIVE and are listed, never DETECTED', () => {
  const input = camera();
  input.probe.format.duration = '5.000000';
  input.probe.format.tags = { encoder: 'Lavf58.45.100' };
  input.signature = 'x264 - core 165 r3222 b35605a';
  const result = evaluateMetadata(input);
  assert.equal(result.outcome, 'INCONCLUSIVE');
  const codes = result.anomalies.map((a) => a.code);
  for (const code of ['SOFTWARE_ENCODER_TAG', 'REENCODE_SIGNATURE', 'NO_CAMERA_METADATA', 'NO_CREATION_TIME', 'EXACT_INTEGER_DURATION']) assert.ok(codes.includes(code), code);
  assert.ok(result.evidence.filter((e) => e.metric.startsWith('anomaly ')).length === codes.length);
});

test('each check fires on its own: variable frame rate, stream duration mismatch, zero date', () => {
  const input = camera();
  input.probe.streams[0].avg_frame_rate = '24/1';
  input.probe.streams[0].r_frame_rate = '30/1';
  input.probe.streams[1].duration = '8.5';
  input.probe.format.tags.creation_time = '0000-00-00T00:00:00Z';
  const codes = evaluateMetadata(input).anomalies.map((a) => a.code);
  assert.deepEqual(codes.sort(), ['NO_CREATION_TIME', 'STREAM_DURATION_MISMATCH', 'VARIABLE_FRAME_RATE']);
});

test('no outcome of this engine is ever DETECTED, whatever the file', () => {
  for (const mutate of [(i) => i, (i) => { i.probe.format.tags = {}; i.signature = 'x264 - core 1'; }, (i) => { i.exif = null; }]) {
    const input = camera();
    mutate(input);
    assert.notEqual(evaluateMetadata(input).outcome, 'DETECTED');
  }
});

test('the normalizer refuses DETECTED from this engine even if an adapter sent it', () => {
  const finding = normalizeFinding(asRaw({ outcome: 'DETECTED', finding: 'x', evidence: [] }));
  assert.equal(finding.outcome, 'INCONCLUSIVE');
  assert.match(finding.notes, /never DETECTED/);
});

test('limitations carry the Paper 1 reasoning and travel with the finding; engine is excluded from the summary', () => {
  assert.match(METADATA_FORENSICS_LIMITATIONS[0], /AUC 0\.99-1\.00 on benchmarks, and that this is leakage, not a real-world signal/);
  assert.match(METADATA_FORENSICS_LIMITATIONS[0], /never reports DETECTED/);
  const finding = normalizeFinding(asRaw({ ...evaluateMetadata(camera()) }));
  assert.equal(finding.engine_id, 'metadata.container.forensics');
  assert.equal(finding.domain, 'Metadata');
  assert.equal(finding.summary_excluded, true);
  assert.equal(finding.limitations[0], METADATA_FORENSICS_LIMITATIONS[0]);
  assert.equal(finding.provenance.source, 'built-in');
  // INCONCLUSIVE anomalies must not push the headline toward "insufficient coverage".
  const noisy = { ...evaluateMetadata({ ...camera(), signature: 'x264 - core 1' }) };
  const report = buildReport({
    engines: [
      { engine_id: 'aasist', execution_status: 'COMPLETED', response: { outcome: 'NOT_DETECTED', confidence: 0.99 } },
      asRaw(noisy),
    ],
  });
  assert.equal(report.summary.counts.total, 1);
});
