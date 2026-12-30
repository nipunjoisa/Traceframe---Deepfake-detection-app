// Thin wrappers around the real TraceFrame API. Nothing here fabricates data.

async function json(response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.detail || `Request failed (HTTP ${response.status})`);
  return body;
}

export const getEngines = () => fetch('/api/v1/engines').then(json);
export const getLimits = () => fetch('/api/v1/limits').then(json);
export const getStatus = (id) => fetch(`/api/v1/analyses/${id}`).then(json);
export const getResults = (id) => fetch(`/api/v1/analyses/${id}/results`).then(json);
export const getFrames = (id) => fetch(`/api/v1/analyses/${id}/frames`).then(json);
export const getWaveform = (id) => fetch(`/api/v1/analyses/${id}/waveform`).then(json);
export const frameUrl = (id, index) => `/api/v1/analyses/${id}/frames/${index}.jpg`;
export const reportUrl = (id, kind) => `/api/v1/analyses/${id}/report.${kind}`;

export async function uploadVideo(file, query, sendToNvidia = false, sendToGemini = false) {
  const body = new FormData();
  body.append('file', file);
  body.append('query', query);
  if (sendToNvidia === true) body.append('nvidia', 'true');
  if (sendToGemini === true) body.append('gemini', 'true');
  return json(await fetch('/api/v1/analyses', { method: 'POST', body }));
}

// Polls the job until it completes or fails, reporting each status to onUpdate.
export async function pollUntilDone(id, onUpdate, { intervalMs = 800, maxWaitMs = 240000 } = {}) {
  const started = Date.now();
  while (Date.now() - started < maxWaitMs) {
    const status = await getStatus(id);
    onUpdate(status);
    if (status.status === 'FAILED') throw new Error(status.error || 'Analysis failed');
    if (status.status === 'COMPLETED') return status;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error('Analysis is taking longer than expected; it may still finish. Refresh to check.');
}

// News context: start (or join) a search, then poll the job. `fresh` asks for a live retry instead of the cache.
export const startNews = (query, fresh = false) =>
  fetch('/api/v1/news', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, fresh }) }).then(json);
export const getNews = (id) => fetch(`/api/v1/news/${id}`).then(json);

// AI analyst summary. The server builds its input from the stored report; 404 when the server has it off.
export const requestAnalystSummary = (id) => fetch(`/api/v1/analyses/${id}/analyst-summary`, { method: 'POST' }).then(json);

// Opt-in AI summary of headlines. Sends only the search text and headline fields; 404 when the server has it off.
export const summariseNews = (query, articles) =>
  fetch('/api/v1/news/summary', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, articles }) }).then(json);
export const getSummaryStatus = () => fetch('/api/v1/news/summary/status').then(json);
// Published fact checks for one claim (only the claim text is sent to Google).
export const checkClaim = (query) =>
  fetch('/api/v1/factcheck', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query }) }).then(json);
