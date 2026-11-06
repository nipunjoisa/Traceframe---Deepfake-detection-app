import axios from 'axios';

// Google Fact Check Tools API, claims:search. The key is read from the environment at call time (never cached, never logged,
// never put in an error message). The result is always an object with a status, so the panel can say what happened instead of
// showing an empty list for every different failure.
export const FACT_CHECK_URL = 'https://factchecktools.googleapis.com/v1alpha1/claims:search';

export const FACT_CHECK_MESSAGES = {
  NOT_CONFIGURED: 'Google fact-check search is not set up: no API key was found, so published fact checks were not searched.',
  OK: 'Google fact-check search answered.',
  NO_RESULTS: 'Google fact-check search worked and found no published fact checks for this text. That is common: most claims have not been fact-checked.',
  KEY_REJECTED: 'Google rejected the fact-check API key. Check that it was copied correctly and that its restrictions allow the Fact Check Tools API.',
  API_NOT_ENABLED: 'The Fact Check Tools API is not enabled for this Google Cloud project. Enable it in the Google Cloud console, then try again.',
  RATE_LIMITED: 'Google fact-check search is rate limited right now (too many requests or the daily quota is used). Try again later.',
  UNAVAILABLE: 'Google fact-check search could not be reached or gave an unexpected answer. The rest of the analysis is not affected.',
};

// Maps an HTTP failure from Google onto one status. Google's error body names the reason; the status code alone is not enough,
// because 403 covers both "API not enabled" and "key not allowed".
export function classifyFailure(status, body) {
  const err = body && typeof body === 'object' ? body.error ?? {} : {};
  const reasons = [...(err.details ?? []).map((d) => d.reason), ...(err.errors ?? []).map((d) => d.reason)].filter(Boolean).join(' ');
  const text = `${reasons} ${err.status ?? ''} ${err.message ?? ''}`;
  if (/SERVICE_DISABLED|accessNotConfigured|has not been used in project|is disabled/i.test(text)) return 'API_NOT_ENABLED';
  if (status === 429 || /RATE_LIMIT|RESOURCE_EXHAUSTED|quota/i.test(text)) return 'RATE_LIMITED';
  if (status === 401 || status === 403 || /API_KEY_INVALID|API_KEY_SERVICE_BLOCKED|API key not valid|PERMISSION_DENIED/i.test(text)) return 'KEY_REJECTED';
  if (status === 400 && /API key|API_KEY/i.test(text)) return 'KEY_REJECTED';
  return 'UNAVAILABLE';
}

const outcome = (status, checks = []) => ({ status, message: FACT_CHECK_MESSAGES[status], checks });

export async function searchFactChecks(query, { env = process.env, http = axios, timeout = 12000 } = {}) {
  const key = String(env.GOOGLE_FACTCHECK_API_KEY ?? '').trim();
  if (!key) return outcome('NOT_CONFIGURED');
  try {
    const { data } = await http.get(FACT_CHECK_URL, { params: { query: String(query).slice(0, 150), key, pageSize: 5 }, timeout });
    const checks = (data?.claims ?? []).slice(0, 5).map((c) => ({ text: c.text, claimant: c.claimant, reviews: c.claimReview ?? [] }));
    return outcome(checks.length ? 'OK' : 'NO_RESULTS', checks);
  } catch (error) {
    // Only the HTTP status is ever reported, never the request (it carries the key) or the raw error text.
    const status = error?.response?.status;
    return outcome(status ? classifyFailure(status, error.response.data) : 'UNAVAILABLE');
  }
}
