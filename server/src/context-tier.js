// Optional context tier: an AI description of the scene, for context only.
//
// SCAFFOLDING ONLY. The only provider is a STUB that returns a fixed canned response; this module makes NO network
// call to any LLM provider. It is OFF by default (CONTEXT_TIER_ENABLED); with it off, nothing here runs and the tier
// is invisible. Its output is never a detection outcome (it has no outcome field), is excluded from coverage math,
// and is not reproducible, so it is stored and shown separately from the forensic record.

export const CONTEXT_TIER_DISCLOSURE =
  'The optional context tier is switched on for this server. If you analyse a clip, sampled video frames and the speech transcript would be sent to an external AI provider, which describes the scene. The description is context only: it is not part of the reproducible forensic record and never changes any engine verdict.';

export const CONTEXT_TIER_NOT_REPRODUCIBLE =
  'NOT part of the reproducible forensic record: the output of an AI model can differ every time it is run and cannot be re-verified from the file.';

export function contextTierEnabled(env = process.env) {
  return ['1', 'true', 'yes', 'on'].includes(String(env.CONTEXT_TIER_ENABLED ?? '').trim().toLowerCase());
}

const PROMPT = 'Describe what is visible and audible in this clip in two sentences, without judging whether it is real.';
export const STUB_RESPONSE = 'STUB RESPONSE (canned, no AI model was called): a person is shown speaking to the camera in an indoor setting.';

// Provider interface: `id`, `model_id`, and `describe({ frames, transcript }) -> { prompt, response }`.
export class StubProvider {
  id = 'stub';
  model_id = 'stub-context-model-0 (canned response, no network)';
  async describe() {
    return { prompt: PROMPT, response: STUB_RESPONSE };
  }
}

const PROVIDERS = { stub: () => new StubProvider() };

export function getProvider(name = 'stub') {
  const make = PROVIDERS[name];
  if (!make) throw new Error(`Context provider "${name}" is not implemented (only "stub" exists; no real provider is wired).`);
  return make();
}

// Returns null when the tier is off, so the stored result and the report carry nothing about it.
export async function runContextTier({ transcript = null, frames = [], env = process.env, now = () => new Date() } = {}) {
  if (!contextTierEnabled(env)) return null;
  const created_at = now().toISOString();
  try {
    const provider = getProvider(env.CONTEXT_TIER_PROVIDER || 'stub');
    const { prompt, response } = await provider.describe({ frames, transcript });
    return { provider: provider.id, model_id: provider.model_id, prompt, response, created_at, reproducible: false };
  } catch (error) {
    return { provider: env.CONTEXT_TIER_PROVIDER || 'stub', model_id: null, prompt: null, response: null, created_at, reproducible: false, error: String(error.message).slice(0, 200) };
  }
}

// What the report exposes. No outcome, no score, no confidence.
export function normalizeContextTier(stored) {
  if (!stored) return null;
  return {
    provider: stored.provider ?? null,
    model_id: stored.model_id ?? null,
    prompt: stored.prompt ?? null,
    response: stored.response ?? null,
    created_at: stored.created_at ?? null,
    error: stored.error ?? null,
    reproducible: false,
    marker: CONTEXT_TIER_NOT_REPRODUCIBLE,
  };
}
