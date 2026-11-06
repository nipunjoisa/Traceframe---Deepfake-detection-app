import { test, expect } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Google fact-check status in the News context panel: each state is said in plain words. The report is patched at the network
// edge (no Google call); the clip upload and engines are real.
const here = path.dirname(fileURLToPath(import.meta.url));
const base = { query: 'FIFA president slaps Lamine Yamal', claim_checks: [], errors: [], tried: [], rate_limited: false, adjudication: { verdict: 'UNVERIFIABLE' }, status: 'NO_RESULTS', articles: [], news_source: 'live', news_retrieved_at: new Date().toISOString(), provider_label: 'Google News' };
const cases = [
  ['not configured', { status: 'NOT_CONFIGURED', message: 'Google fact-check search is not set up: no API key was found, so published fact checks were not searched.' }, /not set up/],
  ['key rejected', { status: 'KEY_REJECTED', message: 'Google rejected the fact-check API key. Check that it was copied correctly and that its restrictions allow the Fact Check Tools API.' }, /rejected the fact-check API key/],
  ['API not enabled', { status: 'API_NOT_ENABLED', message: 'The Fact Check Tools API is not enabled for this Google Cloud project. Enable it in the Google Cloud console, then try again.' }, /not enabled/],
  ['rate limited', { status: 'RATE_LIMITED', message: 'Google fact-check search is rate limited right now (too many requests or the daily quota is used). Try again later.' }, /rate limited/],
  ['no fact-checks', { status: 'NO_RESULTS', message: 'Google fact-check search worked and found no published fact checks for this text. That is common: most claims have not been fact-checked.' }, /found no published fact checks/],
];
for (const [name, fact_check, pattern] of cases) {
  test(`fact check: ${name}`, async ({ page }) => {
    await page.route('**/api/v1/analyses/*/results', async (route) => {
      const r = await route.fetch();
      await route.fulfill({ response: r, json: { ...(await r.json()), context: { ...base, fact_check } } });
    });
    await page.goto('/#analyze');
    await page.waitForTimeout(2500);
    await page.setInputFiles('input[type=file]', path.resolve(here, '../../demo-clips/3_tts_no_face.mp4'));
    await page.getByRole('button', { name: /Analyze clip/ }).click();
    await page.getByRole('button', { name: 'News context', exact: true }).click({ timeout: 10 * 60 * 1000 });
    const status = page.getByTestId('fact-check-status');
    await expect(status).toHaveAttribute('data-status', fact_check.status);
    await expect(status).toContainText(pattern);
    await expect(status).not.toContainText(/\b(400|403|429)\b|Request failed|axios|key=/i);
  });
}
