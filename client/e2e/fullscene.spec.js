import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Full-scene engines through the real stack (needs `npm run demo` with fullscene-service installed).
const here = path.dirname(fileURLToPath(import.meta.url));
const shots = path.resolve(here, '../../docs/screenshots', process.env.E2E_SHOTS_DATE || '2026-11-01');
fs.mkdirSync(shots, { recursive: true });

test('AIGVDet and DeMamba cards: family, third-party label, limitations, no fused score, coverage note', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/#analyze');
  await page.waitForTimeout(2500);
  await page.setInputFiles('input[type=file]', path.resolve(here, '../../demo-clips/3_tts_no_face.mp4'));
  await page.getByRole('button', { name: /Analyze clip/ }).click();
  await expect(page.locator('ol.engines > li').first()).toBeVisible({ timeout: 10 * 60 * 1000 });
  const aig = page.locator('ol.engines > li', { hasText: 'AIGVDet' });
  const dem = page.locator('ol.engines > li', { hasText: 'DeMamba' });
  await expect(aig).toHaveCount(1);
  // DeMamba is ON by default (owner decision, 3 Nov 2026): a verdict row unless the stack runs with DEMAMBA_ENABLED=0 (set E2E_DEMAMBA_OFF=1 then)
  const demambaOn = !process.env.E2E_DEMAMBA_OFF;
  await expect(dem).toHaveCount(demambaOn ? 1 : 0);
  for (const row of demambaOn ? [aig, dem] : [aig]) {
    await expect(row.locator('.verdict')).toHaveText(/DETECTED|NOT DETECTED|INCONCLUSIVE/);
    await row.locator('summary').first().click();
    await expect(row.getByTestId('engine-family')).toContainText('Training-data family');
    await expect(row).toContainText(/uncalibrated/i);
  }
  await expect(aig.getByTestId('engine-family')).toContainText('Moonvalley');
  if (demambaOn) {
    await expect(dem.getByTestId('engine-family')).toContainText('THIRD-PARTY');
    await expect(dem).toContainText('provenance unverified');
    await expect(dem).toContainText('26%');
  }
  // limitations both engines share are shown once in the group's shared note; engine-specific ones sit on the row
  await expect(page.getByText(/Closed-source commercial generators/).first()).toBeAttached();
  await expect(page.getByText(/NOT_DETECTED is not reassurance/).first()).toBeAttached();
  await expect(page.getByText(/Trained on only 550 text-to-video clips/).first()).toBeAttached();
  if (demambaOn) await expect(page.getByText(/THIRD-PARTY fine-tune/).first()).toBeAttached();
  else await expect(page.getByText(/DeMamba/)).toHaveCount(0);
  // no combined score or label anywhere, and the headline never says "independent"
  const body = await page.locator('body').innerText();
  expect(body).not.toMatch(/independent (confirmation|detectors|engines)/i);
  expect(body).not.toMatch(/\bREAL\b|\bFAKE\b/);
  console.log('PAGE_HEIGHT full-scene run, 1080p, rows expanded', await page.evaluate(() => document.documentElement.scrollHeight));
  await aig.scrollIntoViewIfNeeded();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(shots, 'fullscene-cards.png'), fullPage: true });
});
