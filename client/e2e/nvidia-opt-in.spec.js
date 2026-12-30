// The per-upload choice, through the real UI and API. No test here contacts NVIDIA.
//   No key: run against a stack with no NVIDIA_API_KEY.
//   Key: run against an API with a dummy key and NVIDIA_SVD_TARGET on the local mock
//   (scripts/test-helpers/mock-nvidia-grpc.mjs), with E2E_MOCK_CALLS_URL set so calls can be counted.
import { test, expect } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { UPLOAD_NOTICE } from '../../server/src/nvidia-svd.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const shots = path.resolve(here, '../../docs/screenshots', process.env.E2E_SHOTS_DATE || '2026-11-03-nvidia-opt-in');
const clip = (name) => path.resolve(here, '../../demo-clips', name);
const ENGINE = 'NVIDIA Synthetic Video Detector (hosted)';
const LABEL = "Also analyse with NVIDIA's hosted detector";
const mockUrl = process.env.E2E_MOCK_CALLS_URL;
const calls = async (request) => (await (await request.get(mockUrl)).json()).calls;
const box = (page) => page.getByRole('checkbox', { name: LABEL });

// Engines with no result for this clip (not configured, not ticked, not applicable, failed) sit behind one button.
async function showOtherEngines(page) {
  const button = page.getByTestId('other-engines').locator('button');
  if (await button.count() && (await button.getAttribute('aria-expanded')) !== 'true') await button.click();
}
async function open(page) {
  await page.goto('/#analyze');
  await expect(page.getByRole('heading', { name: 'Check a clip.' })).toBeVisible();
  await expect(page.locator('summary', { hasText: /engines live/ })).toBeVisible({ timeout: 20000 });
}
async function submit(page, name) {
  await page.setInputFiles('input[type=file]', clip(name));
  await expect(page.locator('video.drop-preview')).toBeVisible();
  await page.getByRole('button', { name: /Analyze clip/ }).click();
  await expect(page.locator('ol.engines > li').first()).toBeVisible({ timeout: 300000 });
  await showOtherEngines(page);
}
const row = (page) => page.locator('ol.engines > li', { hasText: ENGINE });
const auditLine = (page) => page.getByRole('region', { name: 'Audit' }).locator('div', { has: page.locator('dt', { hasText: 'Sent to NVIDIA' }) }).last();

test('no key: no checkbox, the row says needs NVIDIA_API_KEY, audit says no', async ({ page }) => {
  test.skip(Boolean(mockUrl), 'needs a stack with no key');
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await expect(page.getByRole('note', { name: 'NVIDIA upload notice' })).toHaveCount(0);
  await page.screenshot({ path: path.join(shots, 'upload-no-key.png') });
  await submit(page, '3_tts_no_face.mp4');
  await row(page).locator('summary').first().click();
  await expect(row(page)).toContainText('needs NVIDIA_API_KEY');
  await expect(auditLine(page)).toContainText('no');
  await row(page).screenshot({ path: path.join(shots, 'row-no-key.png') });
});

test('key, UNCHECKED: default unticked, zero NVIDIA calls, row says not requested, headline unchanged', async ({ page, request }) => {
  test.skip(!mockUrl, 'needs the mock-key stack');
  await page.setViewportSize({ width: 1920, height: 1080 });
  await open(page);
  await expect(box(page)).not.toBeChecked();
  await expect(page.getByRole('note', { name: 'NVIDIA upload notice' })).toHaveText(UPLOAD_NOTICE);
  await page.waitForTimeout(3000);
  await page.screenshot({ path: path.join(shots, 'upload-key-unchecked.png') });
  const before = await calls(request);
  await submit(page, '2_deepfake_face.webm');
  expect(await calls(request)).toBe(before);
  await expect(row(page).locator('.verdict')).toContainText('INCONCLUSIVE');
  await expect(page.locator('aside')).toContainText('Signals detected in two domains (face-visual, audio)');
  await expect(page.locator('aside')).not.toContainText('NVIDIA');
  console.log('PAGE_HEIGHT clip 2, unticked, rows collapsed, 1080p', await page.evaluate(() => document.documentElement.scrollHeight));
  await row(page).locator('summary').first().click();
  await expect(row(page)).toContainText('Not requested for this upload');
  await expect(row(page)).toContainText('Reason: not requested for this upload');
  await expect(row(page)).not.toContainText('Ran in');
  const status = page.getByRole('region', { name: 'Engine run status' });
  await expect(status).toContainText('Not requested');
  await expect(status).toContainText('8 of 8 engines ran');
  await expect(auditLine(page)).toContainText('no');
  await row(page).screenshot({ path: path.join(shots, 'row-key-unchecked.png') });
});

test('key, CHECKED with the mock: exactly one call, row shows the labelled test result, audit says yes with a time', async ({ page, request }) => {
  test.skip(!mockUrl, 'needs the mock-key stack');
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await box(page).check();
  await expect(box(page)).toBeChecked();
  await page.waitForTimeout(3000);
  await page.screenshot({ path: path.join(shots, 'upload-key-checked-MOCK.png') });
  const before = await calls(request);
  await submit(page, '3_tts_no_face.mp4');
  expect(await calls(request)).toBe(before + 1);
  await row(page).locator('summary').first().click();
  await expect(row(page).locator('.verdict')).toContainText('DETECTED');
  await expect(row(page)).toContainText('TEST: this answer came from a local test server, not from NVIDIA');
  await expect(auditLine(page)).toContainText(/yes, at /);
  await row(page).screenshot({ path: path.join(shots, 'row-key-checked-MOCK.png') });
  await auditLine(page).screenshot({ path: path.join(shots, 'audit-key-checked-MOCK.png') });
  // The next upload starts unticked again.
  await page.getByRole('link', { name: 'Analyze another clip' }).click();
  await page.goto('/#analyze');
  await expect(box(page)).not.toBeChecked();
});
