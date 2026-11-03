// Real health checks for each registered engine, shared by the API's engine
// status endpoint and scripts/preflight.mjs. Nothing here is hardcoded: an
// engine is Live only if its configured service answers its /health route.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { engineEnabled, ENGINE_REGISTRY } from './registry.js';

const execFileAsync = promisify(execFile);
const VERSION_ARGS = { ffprobe: ['-version'], exiftool: ['-ver'], c2patool: ['--version'] };

async function hasBinary(binary) {
  try {
    await execFileAsync(binary, VERSION_ARGS[binary] ?? ['--version'], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

export const ENGINE_STATUS = {
  LIVE: 'Live',
  OFFLINE: 'Adapter ready, service offline',
  AWAITING: 'Awaiting model/SDK',
  DISABLED: 'Disabled by default',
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
      if (entry.under_development) {
        return { ...base, status: ENGINE_STATUS.AWAITING, detail: entry.awaiting };
      }
      if (entry.builtin) {
        const missing = [];
        for (const binary of entry.binaries ?? []) if (!(await hasBinary(binary))) missing.push(binary);
        return missing.length
          ? { ...base, status: ENGINE_STATUS.OFFLINE, detail: `${missing.join(', ')} not found on PATH` }
          : { ...base, status: ENGINE_STATUS.LIVE, detail: `Built-in (${(entry.binaries ?? []).join(', ') || 'no external tools'})` };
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
