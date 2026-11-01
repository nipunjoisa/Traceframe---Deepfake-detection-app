// News context retrieval: providers, a per-provider request queue, a stale-while-error cache and a search service.
//
// Rules this module keeps:
//  - A provider answers ok (articles), empty (a valid, parseable zero-result reply) or failed (timeout, 429, a plain-text
//    reply, malformed data, network error). A failure is never turned into "empty" and never cached.
//  - Every provider sits behind ONE queue: one request in flight, a minimum spacing between request starts, identical
//    in-flight queries share one upstream call, Retry-After is honoured.
//  - Only headlines, links, source names and dates are kept. No article text is fetched, stored or summarised.
//  - Nothing is fabricated: every article shown or cached came from a real provider response.
import axios from 'axios';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_CACHE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'cache', 'news');
const LEGACY_CACHE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'cache', 'gdelt');
const DAY_MS = 24 * 3600 * 1000;

export const PROVIDER_LABELS = { gdelt: 'GDELT', google_news_rss: 'Google News' };
export const TERMS_NOTE =
  'Headlines and links only: no article text is stored or summarised. Research prototype. GDELT: data from the GDELT Project (https://www.gdeltproject.org/). Google News RSS is made available by Google for personal, non-commercial use in a feed reader; this local research prototype shows headlines and links from it and can be run without it (NEWS_PROVIDERS=gdelt).';

const num = (value, fallback) => (Number.isFinite(Number(value)) && String(value ?? '').trim() !== '' ? Number(value) : fallback);

export function newsConfig(env = process.env) {
  return {
    providers: String(env.NEWS_PROVIDERS || 'gdelt,google_news_rss').split(',').map((s) => s.trim()).filter(Boolean),
    minSpacingMs: num(env.NEWS_MIN_SPACING_MS, 6000),
    timeoutMs: num(env.NEWS_TIMEOUT_MS ?? env.GDELT_TIMEOUT_MS, 20000),
    maxRetries: num(env.NEWS_MAX_RETRIES, 2),
    cooldownMs: num(env.NEWS_COOLDOWN_MS, 60000),
    deadlineMs: num(env.NEWS_DEADLINE_MS, 75000),
    maxArticles: num(env.NEWS_MAX_ARTICLES, 8),
    cacheTtlMs: num(env.NEWS_CACHE_TTL_HOURS ?? env.GDELT_CACHE_TTL_HOURS, 168) * 3600 * 1000,
    emptyTtlMs: num(env.NEWS_EMPTY_TTL_HOURS, 24) * 3600 * 1000,
    cacheDir: env.NEWS_CACHE_DIR || env.GDELT_CACHE_DIR || DEFAULT_CACHE_DIR,
    gdeltUrl: env.GDELT_URL || 'https://api.gdeltproject.org/api/v2/doc/doc',
    googleUrl: env.GOOGLE_NEWS_RSS_URL || 'https://news.google.com/rss/search',
  };
}

// ------------------------------------------------------------------ query handling

// GDELT's DOC syntax chokes on stray punctuation; keep letters, digits, spaces and hyphens in any script.
export function searchQuery(query) {
  return String(query ?? '').replace(/[^\p{L}\p{N}\s-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 150);
}

// Cache key: case, whitespace, quotes and punctuation do not make a different search.
export function normalizeKey(query) {
  return searchQuery(query).toLowerCase();
}

export function cacheFileName(query) {
  return `${crypto.createHash('sha256').update(normalizeKey(query)).digest('hex')}.json`;
}

// ------------------------------------------------------------------ providers
// search(query) -> { status: 'ok' | 'empty' | 'failed', articles, provider, fetchedAt, failureReason?, retryAfterMs? }

const failed = (provider, now, failureReason, extra = {}) => ({ status: 'failed', articles: [], provider, fetchedAt: new Date(now()).toISOString(), failureReason, ...extra });
const answered = (provider, now, articles) => ({ status: articles.length ? 'ok' : 'empty', articles, provider, fetchedAt: new Date(now()).toISOString() });

function retryAfterMs(headers = {}, now) {
  const raw = headers['retry-after'] ?? headers['Retry-After'];
  if (raw === undefined) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(raw);
  return Number.isFinite(date) ? Math.max(0, date - now()) : undefined;
}

// One HTTP attempt, classified. The body is read as text so that a plain-text error can never be mistaken for data.
async function fetchText(http, url, params, { timeoutMs, headers, now, provider }) {
  try {
    const response = await http.get(url, { params, timeout: timeoutMs, headers, responseType: 'text', transformResponse: (x) => x, validateStatus: () => true });
    return { response };
  } catch (error) {
    const timedOut = error.code === 'ECONNABORTED' || /timeout/i.test(String(error.message));
    return { error: failed(provider, now, timedOut ? 'timeout' : 'network') };
  }
}

export function gdeltProvider({ http = axios, config = newsConfig(), now = () => Date.now() } = {}) {
  const provider = 'gdelt';
  return {
    name: provider,
    async search(query) {
      const { response, error } = await fetchText(http, config.gdeltUrl, { query: searchQuery(query), mode: 'artlist', format: 'json', maxrecords: config.maxArticles }, { timeoutMs: config.timeoutMs, now, provider });
      if (error) return error;
      if (response.status === 429) return failed(provider, now, 'rate_limited', { retryAfterMs: retryAfterMs(response.headers, now) });
      if (response.status < 200 || response.status >= 300) return failed(provider, now, `http_${response.status}`);
      const body = String(response.data ?? '').trim();
      // GDELT answers rate limits and bad queries with plain text (sometimes HTTP 200). Only JSON counts as an answer.
      if (!body.startsWith('{') && !body.startsWith('[')) return failed(provider, now, /limit requests|rate/i.test(body) ? 'rate_limited' : 'plain_text_reply');
      let data;
      try {
        data = JSON.parse(body);
      } catch {
        return failed(provider, now, 'malformed_json');
      }
      if (!data || typeof data !== 'object' || Array.isArray(data)) return failed(provider, now, 'malformed_json');
      if (data.articles !== undefined && !Array.isArray(data.articles)) return failed(provider, now, 'malformed_json');
      const articles = (data.articles ?? []).slice(0, config.maxArticles).map((a) => ({ title: a.title, url: a.url, source: a.domain, date: a.seendate, provider })).filter((a) => a.title && a.url);
      return answered(provider, now, articles);
    },
  };
}

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'" };
const decode = (s) => String(s).replace(/<!\[CDATA\[(.*?)\]\]>/gs, '$1').replace(/&(amp|lt|gt|quot|apos|#39);/g, (m) => ENTITIES[m] ?? m).trim();
const tag = (xml, name) => decode(xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`))?.[1] ?? '');

// Parses a Google News RSS search result. Only title, link, source name and date are read; <description> is ignored.
export function parseGoogleRss(xml, { max = 8, provider = 'google_news_rss' } = {}) {
  const items = [...String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]);
  return items.slice(0, max).map((item) => {
    const source = tag(item, 'source');
    let title = tag(item, 'title');
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3));
    const published = Date.parse(tag(item, 'pubDate'));
    return { title, url: tag(item, 'link'), source: source || undefined, date: Number.isFinite(published) ? new Date(published).toISOString() : undefined, provider };
  }).filter((a) => a.title && /^https?:\/\//.test(a.url));
}

export function googleNewsProvider({ http = axios, config = newsConfig(), now = () => Date.now() } = {}) {
  const provider = 'google_news_rss';
  return {
    name: provider,
    async search(query) {
      const { response, error } = await fetchText(http, config.googleUrl, { q: searchQuery(query), hl: 'en-US', gl: 'US', ceid: 'US:en' }, { timeoutMs: config.timeoutMs, now, provider, headers: { 'User-Agent': 'TraceFrame research prototype (headlines and links only)' } });
      if (error) return error;
      if (response.status === 429 || response.status === 503) return failed(provider, now, 'rate_limited', { retryAfterMs: retryAfterMs(response.headers, now) });
      if (response.status < 200 || response.status >= 300) return failed(provider, now, `http_${response.status}`);
      const body = String(response.data ?? '');
      if (!/<rss[\s>]/.test(body)) return failed(provider, now, 'unexpected_reply');
      return answered(provider, now, parseGoogleRss(body, { max: config.maxArticles }));
    },
  };
}

// ------------------------------------------------------------------ queue

// One request in flight, at least `minSpacingMs` between request STARTS, identical in-flight keys share one call.
export class ProviderQueue {
  constructor({ minSpacingMs = 6000, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
    this.minSpacingMs = minSpacingMs;
    this.now = now;
    this.sleep = sleep;
    this.tail = Promise.resolve();
    this.nextStartAt = 0;
    this.inflight = new Map();
    this.upstreamCalls = 0;
  }

  // Seconds until a request could start, for a Retry button.
  waitMs() {
    return Math.max(0, this.nextStartAt - this.now());
  }

  delayNextStart(ms) {
    this.nextStartAt = Math.max(this.nextStartAt, this.now() + ms);
  }

  run(key, fn) {
    if (this.inflight.has(key)) return this.inflight.get(key);
    const job = this.tail.then(async () => {
      const wait = this.nextStartAt - this.now();
      if (wait > 0) await this.sleep(wait);
      this.nextStartAt = this.now() + this.minSpacingMs;
      this.upstreamCalls += 1;
      return fn();
    });
    this.tail = job.then(() => {}, () => {});
    const shared = job.finally(() => this.inflight.delete(key));
    this.inflight.set(key, shared);
    return shared;
  }
}

// ------------------------------------------------------------------ cache

async function readJson(file) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

export function createNewsCache({ dir, legacyDir = LEGACY_CACHE_DIR, now = () => Date.now() } = {}) {
  return {
    // Returns { status, articles, provider, fetchedAt, ageMs } or null. Entries from the old GDELT-only cache are
    // real GDELT answers and are read as such.
    async read(query) {
      const name = cacheFileName(query);
      const entry = (await readJson(path.join(dir, name))) ?? (await readJson(path.join(legacyDir, name)));
      if (!entry || !Array.isArray(entry.articles)) return null;
      const fetchedAt = entry.fetchedAt ?? entry.retrieved_at;
      if (!fetchedAt || !Number.isFinite(Date.parse(fetchedAt))) return null;
      const articles = entry.articles.map((a) => ({ ...a, provider: a.provider ?? entry.provider ?? 'gdelt' }));
      return { status: entry.status ?? (articles.length ? 'ok' : 'empty'), articles, provider: entry.provider ?? 'gdelt', fetchedAt, ageMs: now() - Date.parse(fetchedAt) };
    },
    // Only real answers are stored. A failed result is never written.
    async write(query, result) {
      if (!result || (result.status !== 'ok' && result.status !== 'empty')) return false;
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, cacheFileName(query)), JSON.stringify({ query: normalizeKey(query), status: result.status, provider: result.provider, fetchedAt: result.fetchedAt, articles: result.articles }));
      return true;
    },
  };
}

// ------------------------------------------------------------------ service

const RETRYABLE = new Set(['rate_limited', 'timeout', 'network']);
const REASON_TEXT = { rate_limited: 'rate-limited', timeout: 'timed out', network: 'network error', plain_text_reply: 'sent an error message instead of results', malformed_json: 'sent unreadable data', unexpected_reply: 'sent an unexpected reply', cooling_down: 'cooling down after a rate limit' };

// Plain-language failure for the user: no raw bodies, paths or status internals.
export function failureMessage(tried = []) {
  const real = tried.filter((t) => t.reason !== 'cooling_down');
  const reasons = [...new Set((real.length ? real : tried).map((t) => describeReason(t.reason)))];
  const names = [...new Set(tried.map((t) => PROVIDER_LABELS[t.provider] ?? t.provider))];
  const why = reasons.length ? ` (${reasons.join(', ')})` : '';
  return `News sources did not answer${why}. Tried: ${names.join(', ') || 'none'}.`;
}

export function describeReason(reason) {
  return REASON_TEXT[reason] ?? (String(reason).startsWith('http_') ? 'returned an error' : 'did not answer');
}

export function createNewsService({ env = process.env, config = newsConfig(env), providers, now = () => Date.now(), sleep, http } = {}) {
  const make = { gdelt: gdeltProvider, google_news_rss: googleNewsProvider };
  const list = providers ?? config.providers.filter((n) => make[n]).map((n) => make[n]({ http, config, now }));
  const queues = new Map(list.map((p) => [p.name, new ProviderQueue({ minSpacingMs: config.minSpacingMs, now, sleep })]));
  const cooldown = new Map(); // provider -> time until which it is not asked again after a rate limit
  const cache = createNewsCache({ dir: config.cacheDir, now });
  const jobs = new Map();
  const searches = new Map(); // normalised query -> running job (single flight across the whole search)
  let counter = 0;

  const sleepFn = sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));

  function retryAfterSeconds() {
    const waits = list.map((p) => Math.max(queues.get(p.name).waitMs(), Math.max(0, (cooldown.get(p.name) ?? 0) - now())));
    return Math.ceil(Math.min(...waits, config.cooldownMs) / 1000);
  }

  async function attempt(provider, query, job) {
    const queue = queues.get(provider.name);
    job.current = { provider: provider.name, since: new Date(now()).toISOString() };
    const started = now();
    const result = await queue.run(`${provider.name}:${normalizeKey(query)}`, () => provider.search(query));
    job.tried.push({ provider: provider.name, status: result.status, reason: result.failureReason ?? null, ms: now() - started });
    if (result.status === 'failed' && result.failureReason === 'rate_limited') {
      const pause = Math.max(result.retryAfterMs ?? 0, config.cooldownMs);
      cooldown.set(provider.name, now() + pause);
      queue.delayNextStart(pause);
    }
    return result;
  }

  async function execute(query, job, { fresh }) {
    const cached = await cache.read(query);
    const ttl = cached?.status === 'empty' ? config.emptyTtlMs : config.cacheTtlMs;
    if (cached && !fresh && cached.ageMs < ttl) return finish(job, { ...cached, source: 'cache' });

    const deadline = now() + config.deadlineMs;
    let result = null;
    for (let round = 0; round <= config.maxRetries && !result; round += 1) {
      let retryable = false;
      for (const provider of list) {
        if ((cooldown.get(provider.name) ?? 0) > now()) {
          job.tried.push({ provider: provider.name, status: 'failed', reason: 'cooling_down', ms: 0 });
          continue;
        }
        if (now() > deadline) break;
        const answer = await attempt(provider, query, job);
        if (answer.status !== 'failed') { result = answer; break; }
        if (RETRYABLE.has(answer.failureReason)) retryable = true;
      }
      // Retrying only helps after a rate limit, a timeout or a network error; a plain-text or malformed reply will not change.
      if (result || !retryable || now() > deadline) break;
      // Exponential backoff between rounds (6 s, 12 s ...), never beyond the deadline.
      const backoff = config.minSpacingMs * 2 ** round;
      if (round < config.maxRetries && now() + backoff < deadline) await sleepFn(backoff);
      else break;
    }
    if (result) {
      await cache.write(query, result);
      return finish(job, { ...result, source: 'live' });
    }
    // Both live sources failed. Any cached entry, however old, is better than nothing, and is labelled as such.
    if (cached) return finish(job, { ...cached, source: 'stale-cache', stale: true });
    return finish(job, { status: 'failed', articles: [], provider: null, fetchedAt: null, source: null });
  }

  function finish(job, result) {
    const ageDays = result.fetchedAt ? Math.floor((now() - Date.parse(result.fetchedAt)) / DAY_MS) : null;
    job.state = 'done';
    job.current = null;
    job.result = {
      status: result.status,
      provider: result.provider ?? null,
      provider_label: result.provider ? PROVIDER_LABELS[result.provider] ?? result.provider : null,
      articles: (result.articles ?? []).map((a) => ({ ...a, provider_label: PROVIDER_LABELS[a.provider] ?? a.provider })),
      fetched_at: result.fetchedAt ?? null,
      source: result.source ?? null,
      age_days: result.source === 'stale-cache' || result.source === 'cache' ? ageDays : 0,
      tried: job.tried,
      retry_after_s: result.status === 'failed' ? retryAfterSeconds() : 0,
      message: result.status === 'failed' ? failureMessage(job.tried) : null,
    };
    return job.result;
  }

  return {
    config,
    providers: list.map((p) => p.name),
    queues,
    cache,
    // Starts (or joins) a search and returns its job at once; the result arrives on `job.done`.
    startSearch(query, { fresh = false } = {}) {
      const key = normalizeKey(query);
      const running = searches.get(key);
      if (running && running.state === 'running') return running;
      const job = { id: `n${now().toString(36)}${(counter += 1).toString(36)}`, query: String(query), key, state: 'running', current: null, tried: [], result: null, startedAt: new Date(now()).toISOString() };
      job.done = execute(query, job, { fresh }).catch(() => finish(job, { status: 'failed', articles: [], provider: null, fetchedAt: null, source: null })).finally(() => {
        searches.delete(key);
        setTimeout(() => jobs.delete(job.id), 10 * 60 * 1000).unref?.();
      });
      jobs.set(job.id, job);
      searches.set(key, job);
      return job;
    },
    getJob: (id) => jobs.get(id) ?? null,
    async search(query, options) {
      return this.startSearch(query, options).done;
    },
    // What the API sends to the client (no promise, no internals).
    view(job) {
      return { id: job.id, query: job.query, state: job.state, current_provider: job.current ? PROVIDER_LABELS[job.current.provider] ?? job.current.provider : null, started_at: job.startedAt, tried: job.tried.map((t) => ({ ...t, label: PROVIDER_LABELS[t.provider] ?? t.provider })), result: job.result, terms: TERMS_NOTE };
    },
  };
}
