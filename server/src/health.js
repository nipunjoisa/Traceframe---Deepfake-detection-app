// Real health checks for each registered engine, shared by the API's engine
// status endpoint and scripts/preflight.mjs. Nothing here is hardcoded: an
// engine is Live only if its configured service answers its /health route.
import { engineEnabled, ENGINE_REGISTRY } from './registry.js';

export const ENGINE_STATUS = {
  LIVE: 'Live',
  OFFLINE: 'Adapter ready, service offline',
  AWAITING: 'Awaiting model/SDK',
  DISABLED: 'Disabled by default',
  NOT_CONFIGURED: 'Not configured',
  KEY_SET: 'Key set, not health-checked',
};

// Health URL for an adapter endpoint such as http://127.0.0.1:9000/transcribe.
export function healthUrl(serviceUrl) {
  const url = new URL(serviceUrl);
  return `${url.origin}/health`;
}

export async function checkService(serviceUrl, timeoutMs = 1500) {
  try {
    const response = await fetch(healthUrl(serviceUrl), { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return { ok: false, detail: `health returned HTTP ${response.status}` };
    const body = await response.json().catch(() => ({}));
    // A multi-detector service (DeepfakeBench) lists its loaded detectors; /score/<name> must be one of them.
    const wanted = new URL(serviceUrl).pathname.match(/^\/score\/([^/]+)$/)?.[1];
    if (wanted && body.detectors) {
      return body.detectors[wanted]
        ? { ok: true, detail: String(body.detectors[wanted]) }
        : { ok: false, detail: `detector ${wanted} is not loaded by the service` };
    }
    return { ok: true, detail: body.model ? String(body.model) : 'healthy' };
  } catch (error) {
    return { ok: false, detail: error.name === 'TimeoutError' ? 'health check timed out' : error.cause?.code ?? error.message };
  }
}

export async function engineStatuses(env = process.env) {
  return Promise.all(
    Object.values(ENGINE_REGISTRY).map(async (entry) => {
      const url = entry.env ? String(env[entry.env] ?? '').trim() : '';
      const base = {
        id: entry.engine_id,
        label: entry.label,
        domain: entry.domain,
        environment_variable: entry.env ?? null,
      };
      if (!engineEnabled(entry, env)) {
        return { ...base, status: ENGINE_STATUS.DISABLED, detail: entry.disabled_reason };
      }
      // A hosted engine has no free health route and a real call uploads a video, so only the key is checked.
      // The key's value is never returned.
      if (entry.needs_key) {
        return String(env[entry.needs_key] ?? '').trim()
          ? { ...base, hosted: true, status: ENGINE_STATUS.KEY_SET, detail: `${entry.needs_key} is set; hosted service, not called until a video is analysed` }
          : { ...base, hosted: true, status: ENGINE_STATUS.NOT_CONFIGURED, detail: `needs ${entry.needs_key}` };
      }
      if (entry.under_development) {
        return { ...base, status: ENGINE_STATUS.AWAITING, detail: entry.awaiting };
      }
      if (entry.placeholder) {
        return { ...base, status: ENGINE_STATUS.AWAITING, detail: 'Placeholder: no SDK integrated' };
      }
      if (!url) {
        return entry.awaiting
          ? { ...base, status: ENGINE_STATUS.AWAITING, detail: entry.awaiting }
          : { ...base, status: ENGINE_STATUS.OFFLINE, detail: `${entry.env} is not set` };
      }
      const health = await checkService(url);
      return { ...base, status: health.ok ? ENGINE_STATUS.LIVE : ENGINE_STATUS.OFFLINE, detail: health.detail };
    }),
  );
}
