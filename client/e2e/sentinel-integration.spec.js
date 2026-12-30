// NVIDIA engine and AI analyst summary, through the real UI and API. Works in any start mode: the analyst tests that need
// the section skip unless the stack runs with it on (npm run demo:ai). Screenshots whose data is mocked have MOCK in
// the file name and say so on screen. No test here contacts NVIDIA.
import { test, expect } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const shots = path.resolve(here, '../../docs/screenshots', process.env.E2E_SHOTS_DATE || '2026-11-03-sentinel');
const clip = (name) => path.resolve(here, '../../demo-clips', name);
const ENGINE = 'NVIDIA Synthetic Video Detector (hosted)';
const FOOTER = 'AI-generated from the engine results above; not itself a detector.';

// Engines with no result for this clip (not configured, not ticked, not applicable, failed) sit behind one button.
async function showOtherEngines(page) {
  const button = page.getByTestId('other-engines').locator('button');
  if (await button.count() && (await button.getAttribute('aria-expanded')) !== 'true') await button.click();
}
async function analyse(page, name) {
  await page.goto('/#analyze');
  await expect(page.getByRole('heading', { name: 'Check a clip.' })).toBeVisible();
  await page.setInputFiles('input[type=file]', clip(name));
  await expect(page.locator('video.drop-preview')).toBeVisible();
  await page.getByRole('button', { name: /Analyze clip/ }).click();
  await expect(page.locator('ol.engines > li').first()).toBeVisible({ timeout: 300000 });
  await showOtherEngines(page);
}
const limits = async (request) => (await request.get(`${process.env.E2E_API_URL || 'http://localhost:8000'}/api/v1/limits`)).json();

test('no key: the status panel says needs NVIDIA_API_KEY, the upload notice is absent', async ({ page, request }) => {
  test.skip(Boolean((await limits(request)).nvidia_upload), 'the running API has a key');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#analyze');
  await expect(page.getByRole('heading', { name: 'Check a clip.' })).toBeVisible();
  await expect(page.getByRole('note', { name: 'NVIDIA upload notice' })).toHaveCount(0);
  const summary = page.locator('summary', { hasText: /engines live/ });
  await expect(summary).toBeVisible({ timeout: 20000 });
  await summary.click();
  const line = page.locator('li', { hasText: ENGINE }).first();
  await expect(line).toContainText('Not configured (needs NVIDIA_API_KEY)');
  await page.locator('details', { has: summary }).screenshot({ path: path.join(shots, 'nvidia-status-not-configured.png') });
});

test('no key: a real run shows the row as not configured, with the card, and does not change the headline', async ({ page, request }) => {
  test.skip(Boolean((await limits(request)).nvidia_upload), 'the running API has a key');
  await page.setViewportSize({ width: 1920, height: 1080 });
  await analyse(page, '3_tts_no_face.mp4');
  const row = page.locator('ol.engines > li', { hasText: ENGINE });
  await expect(row).toHaveCount(1);
  await expect(row.locator('.verdict')).toContainText('INCONCLUSIVE');
  await row.locator('summary').first().click();
  await expect(row).toContainText('needs NVIDIA_API_KEY');
  await expect(row).toContainText('nothing was uploaded to NVIDIA');
  await expect(row).toContainText('Reason: not configured');
  await expect(row).toContainText('only a ticked upload is sent to NVIDIA');
  await expect(row).toContainText('faces or voices of people');
  await expect(page.locator('aside').getByText(/Signals detected in one domain \(audio\)/)).toBeVisible();
  await expect(page.locator('aside').getByText(/Layer 1 and AIGVDet did not detect/)).toBeVisible();
  await row.screenshot({ path: path.join(shots, 'nvidia-card-not-configured.png') });
});

test('AI analyst summary is absent when it is off', async ({ page, request }) => {
  test.skip(Boolean((await limits(request)).analyst_summary), 'the running stack has it on');
  await analyse(page, '3_tts_no_face.mp4');
  await expect(page.getByTestId('analyst-summary')).toHaveCount(0);
});

test('AI analyst summary with the stub provider, real API, on clip 2', async ({ page, request }) => {
  const { analyst_summary: analyst } = await limits(request);
  test.skip(analyst?.provider !== 'stub', 'needs npm run demo:ai (stub provider)');
  await page.setViewportSize({ width: 1920, height: 1080 });
  await analyse(page, '2_deepfake_face.webm');
  const section = page.getByTestId('analyst-summary');
  await expect(section).toContainText('AI-generated');
  await expect(section).toContainText('Stub: canned text, nothing is sent anywhere.');
  await expect(section.getByTestId('analyst-footer')).toHaveCount(0); // nothing until asked
  const before = await page.locator('ol.engines .verdict').allTextContents();
  await section.getByRole('button', { name: 'Generate AI analyst summary' }).click();
  await expect(section).toHaveAttribute('data-state', 'ok');
  await expect(section.getByTestId('analyst-stub-label')).toContainText('STUB');
  await expect(section.getByTestId('analyst-overall')).toContainText('mixed or unclear');
  await expect(section.getByTestId('analyst-footer')).toHaveText(FOOTER);
  await expect(section).toContainText('Engine disagreement');
  await expect(section).toContainText('DeepFakeBench engines share one training set');
  expect(await page.locator('ol.engines .verdict').allTextContents()).toEqual(before); // verdicts unchanged
  const order = await page.evaluate(() => {
    const last = [...document.querySelectorAll('ol.engines')].at(-1);
    return Boolean(last.compareDocumentPosition(document.querySelector('[data-testid=analyst-summary]')) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  expect(order).toBe(true); // below the evidence, as the footer says
  await section.screenshot({ path: path.join(shots, 'analyst-summary-stub.png') });
  console.log('PAGE_HEIGHT clip 2, stub analyst summary open, 1080p', await page.evaluate(() => document.documentElement.scrollHeight));
});

test('MOCK rejected analyst output: only the plain message is shown', async ({ page }) => {
  await page.route('**/api/v1/limits', async (route) => {
    const body = await (await route.fetch()).json();
    await route.fulfill({ json: { ...body, analyst_summary: { enabled: true, auto: false, provider: 'anthropic', model: 'mock' } } });
  });
  await page.route('**/analyst-summary', (route) => route.fulfill({ json: {
    status: 'failed', rejected: true, message: 'The AI analyst summary could not be verified and is not shown',
    audit: { provider: 'anthropic', model: 'mock', timestamp: '2026-11-03T00:00:00Z', systemPrompt: 'mock', userPrompt: 'mock', validation: { ok: false, errors: ['claims certainty'] }, note: 'mock' },
  } }));
  await analyse(page, '3_tts_no_face.mp4');
  const section = page.getByTestId('analyst-summary');
  await expect(section).toContainText('Sends the engine results to Anthropic. No video or frames are sent.');
  await section.getByRole('button', { name: 'Generate AI analyst summary' }).click();
  await expect(section).toHaveAttribute('data-state', 'rejected');
  await expect(section).toContainText('could not be verified and is not shown');
  await expect(section.getByTestId('analyst-footer')).toHaveCount(0);
});

test('MOCK NVIDIA analyst on an unticked upload: no button, and it says why', async ({ page, request }) => {
  test.skip(Boolean((await limits(request)).nvidia_upload), 'the running API has a key');
  await page.route('**/api/v1/limits', async (route) => {
    const body = await (await route.fetch()).json();
    await route.fulfill({ json: { ...body, analyst_summary: { enabled: true, auto: true, provider: 'nvidia', model: 'mock' } } });
  });
  let requested = 0;
  await page.route('**/analyst-summary', (route) => { requested += 1; return route.abort(); });
  await analyse(page, '3_tts_no_face.mp4');
  const section = page.getByTestId('analyst-summary');
  await expect(section).toContainText('only for uploads where NVIDIA was ticked');
  await expect(section.getByRole('button', { name: 'Generate AI analyst summary' })).toHaveCount(0);
  expect(requested).toBe(0); // not even in automatic mode
});
