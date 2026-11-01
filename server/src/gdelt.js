// GDELT news search with an on-disk cache (keyed by query, 24 h TTL by default)
// and one retry with backoff. GDELT allows roughly one request per 5 s and
// answers 429 under load. Results are only ever real GDELT responses: cached
// results keep their original retrieval time and are labelled as cached.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import axios from 'axios';

const GDELT_URL = process.env.GDELT_URL || 'https://api.gdeltproject.org/api/v2/doc/doc';
const DEFAULT_CACHE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'cache', 'gdelt');

export const RATE_LIMIT_MESSAGE =
  'GDELT is rate-limiting requests (HTTP 429). No news results could be retrieved right now; ' +
  'try again in a minute.';

// Cache lifetime: GDELT_CACHE_TTL_HOURS, default 7 days. News about past events does not change, and a short
// TTL forces a scramble to re-warm the cache on demo day.
export const DEFAULT_CACHE_TTL_HOURS = 168;
export function cacheTtlMs(env = process.env) {
  const hours = Number(env.GDELT_CACHE_TTL_HOURS);
  return (Number.isFinite(hours) && hours > 0 ? hours : DEFAULT_CACHE_TTL_HOURS) * 3600 * 1000;
}

export function cacheKey(query) {
  return crypto.createHash('sha256').update(query.trim().toLowerCase()).digest('hex');
}

// GDELT's DOC query language chokes on stray punctuation (a trailing "." or "?" can turn a sentence into
// an invalid query). Keep letters, digits, spaces and hyphens in any script.
export function gdeltQuery(query) {
  return String(query).replace(/[^\p{L}\p{N}\s-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 150);
}

export async function fetchArticles(query, http = axios) {
  const { data } = await http.get(GDELT_URL, {
    params: { query: gdeltQuery(query), mode: 'artlist', format: 'json', maxrecords: 6 },
    // GDELT can take ~15 s to answer 429 under load; a shorter timeout hides the rate limit.
    timeout: Number(process.env.GDELT_TIMEOUT_MS || 20000),
  });
  // GDELT answers some problems with HTTP 200 and a plain-text message. That is an error to report,
  // not "no articles", and must never be cached as an empty result.
  if (typeof data === 'string' || data === null || typeof data !== 'object') {
    throw new Error(`GDELT replied with a message instead of results: ${String(data).replace(/\s+/g, ' ').slice(0, 120)}`);
  }
  return (data.articles || []).slice(0, 6).map((a) => ({ title: a.title, url: a.url, source: a.domain, date: a.seendate }));
}

async function readCache(file) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

const isRetryable = (error) => error.response?.status === 429 || !error.response;

export async function searchGdelt(query, options = {}) {
  const {
    cacheDir = process.env.GDELT_CACHE_DIR || DEFAULT_CACHE_DIR,
    ttlMs = cacheTtlMs(),
    retryDelayMs = Number(process.env.GDELT_RETRY_DELAY_MS || 5000),
    request = fetchArticles,
    now = () => Date.now(),
  } = options;
  const file = path.join(cacheDir, `${cacheKey(query)}.json`);
  const cached = await readCache(file);

  if (cached && now() - Date.parse(cached.retrieved_at) < ttlMs) {
    return { articles: cached.articles, source: 'cache', retrieved_at: cached.retrieved_at, rate_limited: false, error: null };
  }

  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    try {
      const articles = await request(query);
      const retrievedAt = new Date(now()).toISOString();
      await fs.mkdir(cacheDir, { recursive: true });
      await fs.writeFile(file, JSON.stringify({ query, retrieved_at: retrievedAt, articles }));
      return { articles, source: 'live', retrieved_at: retrievedAt, rate_limited: false, error: null };
    } catch (error) {
      lastError = error;
      if (!isRetryable(error)) break;
    }
  }

  const rateLimited = lastError?.response?.status === 429;
  const error = rateLimited ? RATE_LIMIT_MESSAGE : `GDELT unavailable: ${String(lastError?.message).slice(0, 120)}`;
  // An expired cache entry is still a real GDELT result: offer it, clearly labelled as stale.
  if (cached) {
    return { articles: cached.articles, source: 'stale-cache', retrieved_at: cached.retrieved_at, rate_limited: rateLimited, error };
  }
  return { articles: [], source: null, retrieved_at: null, rate_limited: rateLimited, error };
}
