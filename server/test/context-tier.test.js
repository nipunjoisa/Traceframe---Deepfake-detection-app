import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTEXT_TIER_DISCLOSURE, CONTEXT_TIER_NOT_REPRODUCIBLE, STUB_RESPONSE, StubProvider, contextTierEnabled, getProvider, normalizeContextTier, runContextTier,
} from '../src/context-tier.js';
import { buildReport } from '../src/normalize.js';

const engines = [
  { engine_id: 'layer1_clip', execution_status: 'COMPLETED', response: { outcome: 'NOT_DETECTED', finding: 'x', decision_confidence: 0.9, margin: 1 } },
  { engine_id: 'aasist', execution_status: 'COMPLETED', response: { outcome: 'DETECTED', confidence: 0.99 } },
];

test('the tier is OFF by default and then runs nothing and leaves no trace', async () => {
  assert.equal(contextTierEnabled({}), false);
  assert.equal(contextTierEnabled({ CONTEXT_TIER_ENABLED: 'false' }), false);
  assert.equal(await runContextTier({ env: {} }), null);
  const report = buildReport({ metadata: { has_audio: true }, engines });
  assert.equal('context_tier' in report, false);
});

test('with the flag on, the stub returns its fixed canned response and makes no network call', async () => {
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error('network is not allowed'); };
  try {
    const out = await runContextTier({ env: { CONTEXT_TIER_ENABLED: 'true' }, transcript: 'hello', now: () => new Date('2026-10-31T00:00:00Z') });
    assert.equal(calls, 0);
    assert.equal(out.provider, 'stub');
    assert.equal(out.response, STUB_RESPONSE);
    assert.match(out.model_id, /stub/);
    assert.equal(out.created_at, '2026-10-31T00:00:00.000Z');
    assert.equal(out.reproducible, false);
    assert.ok(out.prompt);
    assert.deepEqual(await new StubProvider().describe(), { prompt: out.prompt, response: out.response });
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('an unknown provider is reported as an error in the tier, never as a verdict, and nothing is called', async () => {
  assert.throws(() => getProvider('openai'), /not implemented/);
  const out = await runContextTier({ env: { CONTEXT_TIER_ENABLED: 'true', CONTEXT_TIER_PROVIDER: 'openai' } });
  assert.match(out.error, /not implemented/);
  assert.equal(out.response, null);
});

test('the tier never produces DETECTED and is excluded from findings, counts and coverage', async () => {
  const tier = await runContextTier({ env: { CONTEXT_TIER_ENABLED: 'on' } });
  const base = buildReport({ metadata: { has_audio: true }, engines });
  const withTier = buildReport({ metadata: { has_audio: true }, engines, context_tier: tier });
  assert.deepEqual(withTier.findings.map((f) => f.engine_id), base.findings.map((f) => f.engine_id));
  assert.deepEqual(withTier.summary, base.summary);
  assert.equal(withTier.summary.line, base.summary.line);
  for (const key of ['outcome', 'status', 'confidence', 'raw_score', 'score']) assert.equal(key in withTier.context_tier, false, key);
  assert.equal(JSON.stringify(withTier.context_tier).includes('"DETECTED"'), false);
});

test('the audit record carries model, prompt, timestamp, raw response and the not-reproducible marker', async () => {
  const tier = normalizeContextTier(await runContextTier({ env: { CONTEXT_TIER_ENABLED: '1' } }));
  assert.ok(tier.model_id && tier.prompt && tier.created_at && tier.response);
  assert.equal(tier.reproducible, false);
  assert.equal(tier.marker, CONTEXT_TIER_NOT_REPRODUCIBLE);
  assert.match(tier.marker, /NOT part of the reproducible forensic record/);
});

test('the privacy disclosure says frames and transcript would be sent to an external provider', () => {
  assert.match(CONTEXT_TIER_DISCLOSURE, /frames and the speech transcript would be sent to an external AI provider/);
});
