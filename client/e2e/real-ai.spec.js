import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// LIVE check of the AI headline summary through the real UI, real news providers and the configured real summariser.
// Runs only with E2E_REAL_AI=1 against `npm run demo:ai:local` (or :claude). Not part of the normal suite.
const here = path.dirname(fileURLToPath(import.meta.url));
const shots = path.resolve(here, '../../docs/screenshots', process.env.E2E_SHOTS_DATE || '2026-11-01');
fs.mkdirSync(shots, { recursive: true });
test.skip(!process.env.E2E_REAL_AI, 'live summariser check: set E2E_REAL_AI=1');
test.setTimeout(30 * 60 * 1000);
const RUNS = Number(process.env.E2E_REAL_AI_RUNS || 5);

for (const [slug, query] of [['nancy', 'Nancy Reagan'], ['fifa', 'FIFA president slaps Lamine Yamal']]) {
  test(`live summary: ${query}`, async ({ page }) => {
    const answers = [];
    page.on('response', async (r) => {
      if (r.url().endsWith('/api/v1/news/summary')) answers.push(await r.json().catch(() => ({ status: 'unreadable' })));
    });
    await page.goto('/#analyze');
    await page.waitForTimeout(2500);
    await page.locator('input[placeholder^="e.g."]').fill(query);
    await page.setInputFiles('input[type=file]', path.resolve(here, '../../demo-clips/3_tts_no_face.mp4'));
    await page.getByRole('button', { name: /Analyze clip/ }).click();
    const panel = page.getByRole('region', { name: 'News context' });
    await page.getByRole('button', { name: 'News context', exact: true }).click({ timeout: 10 * 60 * 1000 });
    await expect(panel).toBeVisible();
    const button = page.getByRole('button', { name: 'Summarise with AI' });
    await expect(button).toBeVisible({ timeout: 120000 });
    await expect(panel).toContainText(/\d+ articles? from/, { timeout: 120000 });
    for (let i = 1; i <= RUNS; i += 1) {
      const before = answers.length;
      await button.click();
      await expect.poll(() => answers.length, { timeout: 180000 }).toBeGreaterThan(before);
      await expect(page.getByTestId('news-summary')).not.toContainText('Summarising the headlines…', { timeout: 30000 });
      const a = answers[answers.length - 1];
      const chip = await page.getByTestId('relevance-chip').textContent().catch(() => null);
      console.log('REAL_AI ' + JSON.stringify({
        query, run: i, status: a.status, chip, relevance: a.result?.relevance, matched: a.result?.matched, summary: a.result?.summary, gaps: a.result?.gaps,
        validation: a.audit?.validation, provider: a.audit?.provider, model: a.audit?.model, seconds_hint: a.audit?.timestamp,
        raw: a.status === 'ok' ? undefined : a.audit?.rawResponse,
      }));
      if (i === 1) {
        await page.getByTestId('summary-audit').locator('summary').click().catch(() => {});
        await panel.scrollIntoViewIfNeeded();
        await page.waitForTimeout(800);
        await page.getByTestId('news-summary').screenshot({ path: path.join(shots, `real-ai-${slug}.png`) });
        fs.writeFileSync(path.join('/tmp', `real-ai-${slug}-audit.json`), JSON.stringify(a.audit ?? null, null, 2));
      }
    }
    const ok = answers.filter((a) => a.status === 'ok').length;
    console.log('REAL_AI_RATE ' + JSON.stringify({ query, runs: answers.length, ok, rejected: answers.filter((a) => a.rejected).length, failed_other: answers.filter((a) => a.status !== 'ok' && !a.rejected).length }));
  });
}
