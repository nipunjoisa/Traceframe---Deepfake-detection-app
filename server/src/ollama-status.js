import axios from 'axios';

// Local Ollama helpers for the headline summariser: a live probe (running? model downloaded? model loaded in memory?),
// a start-up warm-up, and the "has this model answered yet" memory that gives the FIRST call a longer timeout.
export const KEEP_ALIVE = '30m';
export const FIRST_CALL_TIMEOUT_MS = 120000;

export const OLLAMA_MESSAGES = {
  not_running: 'The local AI (Ollama) is not running. Start it with `ollama serve`, then try again.',
  model_missing: (model) => `The local AI model ${model} has not been downloaded. Run \`ollama pull ${model}\`, then try again.`,
  loading: 'The local AI model is still loading into memory (the first use after a start can take a minute or two). Try again shortly.',
  timeout: (s) => `The local AI model took longer than ${s} seconds to answer. Try again.`,
};

const loaded = new Set();   // models that have answered (or been warmed) in this process
const warm = { state: 'idle', model: null, startedAt: null, finishedAt: null, reason: null };

export const isWarm = (model) => loaded.has(model);
export const markWarm = (model) => { loaded.add(model); };
export const resetOllamaState = () => { loaded.clear(); Object.assign(warm, { state: 'idle', model: null, startedAt: null, finishedAt: null, reason: null }); };

const same = (m, model) => m?.name === model || m?.model === model;

// Live facts from Ollama itself. Never throws.
export async function probeOllama({ url, model, http = axios, timeoutMs = 2000 }) {
  const out = { reachable: false, installed: false, loaded: false };
  try {
    const tags = await http.get(`${url}/api/tags`, { timeout: timeoutMs, validateStatus: () => true });
    if (tags.status !== 200) return out;
    out.reachable = true;
    out.installed = (tags.data?.models ?? []).some((m) => same(m, model));
    const ps = await http.get(`${url}/api/ps`, { timeout: timeoutMs, validateStatus: () => true }).catch(() => null);
    out.loaded = ps?.status === 200 && (ps.data?.models ?? []).some((m) => same(m, model));
  } catch { /* not running */ }
  return out;
}

// What the panel shows: ready / warming / not_running / model_missing / failed / idle, with a plain message.
export async function ollamaStatus(config, { http = axios } = {}) {
  const model = config.model;
  const live = await probeOllama({ url: config.ollamaUrl, model, http });
  let state;
  if (!live.reachable) state = 'not_running';
  else if (!live.installed) state = 'model_missing';
  else if (live.loaded) { state = 'ready'; markWarm(model); }
  else if (warm.state === 'warming') state = 'warming';
  else state = 'idle';
  const message = state === 'not_running' ? OLLAMA_MESSAGES.not_running
    : state === 'model_missing' ? OLLAMA_MESSAGES.model_missing(model)
    : state === 'warming' ? 'Warming the local model. The first use after a start can take a minute or two.'
    : state === 'idle' ? 'The local model is not loaded yet; the first summary will load it and can take a minute or two.'
    : 'The local model is loaded and ready.';
  return { provider: 'ollama', model, state, message, reachable: live.reachable, installed: live.installed, loaded: live.loaded };
}

// Fire-and-forget at start-up: a tiny generation that loads the model and keeps it for KEEP_ALIVE. Never throws.
export async function warmUp(config, { http = axios, timeoutMs = FIRST_CALL_TIMEOUT_MS } = {}) {
  if (warm.state === 'warming') return { ...warm };
  Object.assign(warm, { state: 'warming', model: config.model, startedAt: Date.now(), finishedAt: null, reason: null });
  try {
    const r = await http.post(`${config.ollamaUrl}/api/generate`,
      { model: config.model, prompt: 'ok', stream: false, keep_alive: KEEP_ALIVE, options: { num_predict: 1, temperature: 0 } },
      { timeout: timeoutMs, validateStatus: () => true });
    if (r.status === 200) { markWarm(config.model); warm.state = 'ready'; }
    else { warm.state = 'failed'; warm.reason = r.status === 404 ? 'model_missing' : 'error'; }
  } catch (e) {
    warm.state = 'failed';
    warm.reason = e.code === 'ECONNREFUSED' || e.code === 'ENOTFOUND' ? 'not_running' : e.code === 'ECONNABORTED' || /timeout/i.test(e.message) ? 'timeout' : 'error';
  }
  warm.finishedAt = Date.now();
  return { ...warm };
}
export const warmState = () => ({ ...warm });
