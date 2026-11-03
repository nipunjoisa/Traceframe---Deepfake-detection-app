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

async function analyse(page, name) {
  await page.goto('/#analyze');
  await expect(page.getByRole('heading', { name: 'Check a clip.' })).toBeVisible();
  await page.setInputFiles('input[type=file]', clip(name));
  await expect(page.locator('video.drop-preview')).toBeVisible();
  await page.getByRole('button', { name: /Analyze clip/ }).click();
  await expect(page.locator('ol.engines > li').first()).toBeVisible({ timeout: 300000 });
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
  await expect(row).toContainText('the video is uploaded to NVIDIA for analysis');
  await expect(row).toContainText('faces or voices of people');
  await expect(page.locator('aside').getByText(/Signals detected in one domain \(audio\)/)).toBeVisible();
  await expect(page.locator('aside').getByText(/Layer 1 and AIGVDet did not detect/)).toBeVisible();
  await row.screenshot({ path: path.join(shots, 'nvidia-card-not-configured.png') });
});

test('MOCK key set: the upload notice and a card with a result, for layout only', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/api/v1/limits', async (route) => {
    const body = await (await route.fetch()).json();
    await route.fulfill({ json: { ...body, nvidia_upload: { notice: "This server has an NVIDIA API key, so each video (without its audio) is also uploaded to NVIDIA for analysis; NVIDIA's trial terms let it record uploads to improve its models." } } });
  });
  await page.goto('/#analyze');
  await expect(page.getByRole('heading', { name: 'Check a clip.' })).toBeVisible();
  const notice = page.getByRole('note', { name: 'NVIDIA upload notice' });
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('uploaded to NVIDIA');
  await page.waitForTimeout(3500); // let the brain assemble
  await page.screenshot({ path: path.join(shots, 'nvidia-upload-notice-MOCK-limits.png') });

  await page.route('**/api/v1/analyses/*/results', async (route) => {
    const report = await (await route.fetch()).json();
    const finding = report.findings.find((f) => f.engine_id === 'fullscene.frequency.nvidia_svd');
    Object.assign(finding, {
      outcome: 'NOT_DETECTED', status: 'NOT_DETECTED', inconclusive_reason: null, raw_score: 0.1234,
      raw_score_label: "the probability NVIDIA's detector reported, compared with its documented default threshold of 0.3. It is uncalibrated on this platform and is not a probability that the clip is fake.",
      caution: 'Uncalibrated: no calibration mapping is registered for this engine, so its score is a raw model output and not a probability. Weigh this outcome accordingly.',
      notes: 'MOCK RESPONSE, LAYOUT ONLY: NVIDIA was not called and this number is test data.',
      warnings: ['MOCK: this clip was re-encoded before upload (example of the warning shown).'],
      evidence: { items: [{ metric: 'threshold', value: 0.3 }, { metric: 'threshold_source', value: "NVIDIA's documented default (nim-clients synthetic-video-detector docs/v1.md, scripts/v1/constants.py)" }, { metric: 'video_sent', value: 'original H.264 video stream, audio removed' }] },
      execution: { status: 'COMPLETED', duration_ms: 1000 },
    });
    await route.fulfill({ json: report });
  });
  await analyse(page, '3_tts_no_face.mp4');
  const row = page.locator('ol.engines > li', { hasText: ENGINE });
  await row.locator('summary').first().click();
  await expect(row).toContainText('MOCK RESPONSE');
  await row.screenshot({ path: path.join(shots, 'nvidia-card-MOCK-result.png') });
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
    await route.fulfill({ json: { ...body, analyst_summary: { enabled: true, auto: false, provider: 'nvidia', model: 'mock' } } });
  });
  await page.route('**/analyst-summary', (route) => route.fulfill({ json: {
    status: 'failed', rejected: true, message: 'The AI analyst summary could not be verified and is not shown',
    audit: { provider: 'nvidia', model: 'mock', timestamp: '2026-11-03T00:00:00Z', systemPrompt: 'mock', userPrompt: 'mock', validation: { ok: false, errors: ['claims certainty'] }, note: 'mock' },
  } }));
  await analyse(page, '3_tts_no_face.mp4');
  const section = page.getByTestId('analyst-summary');
  await expect(section).toContainText('Sends the engine results and the transcript to NVIDIA. No video or frames are sent.');
  await section.getByRole('button', { name: 'Generate AI analyst summary' }).click();
  await expect(section).toHaveAttribute('data-state', 'rejected');
  await expect(section).toContainText('could not be verified and is not shown');
  await expect(section.getByTestId('analyst-footer')).toHaveCount(0);
});
