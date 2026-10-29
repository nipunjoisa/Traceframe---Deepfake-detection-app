import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const clip = path.resolve(here, '../../demo-clips/1_real_face.mp4');
const shots = path.resolve(here, '../../docs/screenshots/2026-10-30', process.env.E2E_SHOTS_SUBDIR || '');
fs.mkdirSync(shots, { recursive: true });
const shot = (page, name) => page.screenshot({ path: path.join(shots, name + '.png') });

test('upload -> loading -> results with the real API', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  await page.goto('/#analyze');
  await expect(page.getByRole('heading', { name: 'Check a clip.' })).toBeVisible();
  await page.waitForTimeout(3500); // let the brain assemble
  await shot(page, '01-upload');

  await page.setInputFiles('input[type=file]', clip);
  await expect(page.locator('video.drop-preview')).toBeVisible();
  await shot(page, '02-upload-with-clip');
  await page.getByRole('button', { name: /Analyze clip/ }).click();

  await expect(page.locator('.pct')).toBeVisible();
  await page.waitForTimeout(1500);
  await shot(page, '03-loading');

  await expect(page.locator('ol.engines > li').first()).toBeVisible({ timeout: 10 * 60 * 1000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(shots, '04-results-dark-full.png'), fullPage: true });
  await shot(page, '04-results-dark');

  // every engine row shows one of the allowed verdict labels
  const rows = page.locator('ol.engines > li');
  const count = await rows.count();
  expect(count).toBeGreaterThan(0);
  const allowed = ['DETECTED', 'NOT DETECTED', 'INCONCLUSIVE', 'N/A', 'UNVERIFIABLE'];
  for (let i = 0; i < count; i++) {
    const verdict = (await rows.nth(i).locator('.verdict').innerText()).trim();
    expect(allowed, `row ${i} verdict "${verdict}"`).toContain(verdict);
  }

  // Layer 1 is a real engine and its limitations are visible on its card
  const layer1 = page.locator('ol.engines > li', { hasText: 'Layer 1 unified detector' });
  await expect(layer1).toHaveCount(1);
  await expect(layer1.getByText('Limitations of this engine')).toBeVisible();
  await expect(layer1).toContainText('weak evidence');
  await expect(layer1).toContainText('0.483');
  await layer1.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(500);
  await shot(page, '04b-layer1-card');

  // the open-set card is honest: raw score, not interpreted, not evidence of an unseen generator
  const openSet = page.getByRole('region', { name: 'Unseen-content score' });
  await expect(openSet).toContainText('RAW SCORE ONLY, NOT INTERPRETED');
  await expect(openSet).toContainText('dataset identity rather than generator novelty');
  await expect(openSet).toContainText('must not be read as evidence of an unseen generator');
  await expect(page.locator('body')).not.toContainText('YET TO BE FINISHED');
  await openSet.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(500);
  await shot(page, '04c-open-set-card');

  // no fused score / bare REAL-FAKE verdict anywhere on the page
  const text = await page.locator('body').innerText();
  expect(text).not.toMatch(/\b(REAL|FAKE)\b(?!\s*(-|\w))/);
  expect(text).not.toMatch(/overall (score|verdict)|fused score|authenticity score/i);

  await page.getByRole('button', { name: /Switch to light mode/ }).click();
  await page.waitForTimeout(800);
  await shot(page, '05-results-light');
  await page.getByRole('button', { name: /Switch to dark mode/ }).click();

  // PDF export must not throw
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30000 }),
    page.getByRole('button', { name: /Download PDF report/ }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.pdf$/);

  expect(errors, errors.join('\n')).toEqual([]);
});
