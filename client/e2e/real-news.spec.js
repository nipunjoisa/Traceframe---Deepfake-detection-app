// Real UI, real API, real providers (needs network). Runs only with E2E_REAL_NEWS=1:
//   E2E_REAL_NEWS=1 npx playwright test e2e/real-news.spec.js
// For each query it records what the panel actually showed.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const clip = path.resolve(here, '../../demo-clips/3_tts_no_face.mp4');
const shots = path.resolve(here, '../../docs/screenshots', process.env.E2E_SHOTS_DATE || '2026-11-01');
fs.mkdirSync(shots, { recursive: true });
const QUERIES = [
  ['cached demo query', 'Nancy Reagan'],
  ['warmed this session (cached now)', 'deepfake'],
  ['uncached, a sentence like the one that failed for the user', 'FIFA president slaps Lamine Yamal'],
  ['nonsense (genuine empty)', 'xqzvbn qrtplw zzkjhd'],
];

test.skip(!process.env.E2E_REAL_NEWS, 'set E2E_REAL_NEWS=1 to run against the real news providers');

for (const [i, [name, q]] of QUERIES.entries()) {
  test(`real news search ${i + 1}: ${name}: "${q}"`, async ({ page }) => {
    await page.goto('/#analyze');
    await page.waitForTimeout(2500);
    await page.setInputFiles('input[type=file]', clip);
    await page.locator('input[placeholder^="e.g."]').fill(q);
    const started = Date.now();
    await page.getByRole('button', { name: /Analyze clip/ }).click();
    const panel = page.getByRole('region', { name: 'News context' });
    await page.getByRole('button', { name: 'News context', exact: true }).click({ timeout: 10 * 60 * 1000 });
    await expect(panel).toBeVisible();
    // wait until the panel leaves the loading state
    await expect.poll(async () => panel.getAttribute('data-state'), { timeout: 120000, intervals: [1000] }).not.toBe('loading');
    const state = await panel.getAttribute('data-state');
    const headline = (await panel.locator('p.t-body').first().innerText()).trim();
    const links = await panel.locator('li a').count();
    const via = links ? (await panel.locator('li').first().innerText()).split('·').pop().trim() : '-';
    console.log(`REAL_NEWS ${JSON.stringify({ query: q, state, links, via, seconds: Math.round((Date.now() - started) / 1000), headline })}`);
    await panel.scrollIntoViewIfNeeded();
    await page.waitForTimeout(2000);
    await panel.screenshot({ path: path.join(shots, `real-news-${i + 1}-${state}.png`) });
  });
}
