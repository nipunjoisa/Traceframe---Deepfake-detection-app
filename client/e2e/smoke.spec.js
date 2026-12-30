import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const clip = path.resolve(here, '../../demo-clips/1_real_face.mp4');
const shots = path.resolve(here, '../../docs/screenshots', process.env.E2E_SHOTS_DATE || '2026-10-30', process.env.E2E_SHOTS_SUBDIR || '');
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
  // collapsed by default: the verdict is visible on the one-line row, the detail only after expanding it
  await expect(layer1.locator('.verdict')).toBeVisible();
  await expect(layer1.getByText('Limitations of this engine')).toBeHidden();
  await layer1.locator('summary').first().click();
  // (i) shows what the detector is; the details of this result are behind the "+"
  await expect(layer1.getByTestId('engine-description')).toBeVisible();
  await expect(layer1.getByTestId('engine-description')).toContainText('CLIP ViT-B/16');
  await expect(layer1.getByText('Limitations of this engine')).toBeHidden();
  await layer1.getByTestId('engine-more').locator(':scope > summary').click();
  await expect(layer1.getByText('Limitations of this engine')).toBeVisible();
  await expect(layer1).toContainText('weak evidence');
  await expect(layer1).toContainText('0.483');
  await layer1.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(500);
  await shot(page, '04b-layer1-card');

  // engines are grouped by modality; each DeepFakeBench detector is its own card, never combined
  const face = page.getByRole('region', { name: 'Face forensics' });
  // Up front: the engines that gave a result (Layer 1 and four DeepFakeBench models). Without GEMINI_API_KEY the Gemini face
  // read has no result, so it is behind the "other engines" button, as INCONCLUSIVE (not configured).
  await expect(face.locator('ol.engines > li')).toHaveCount(5);
  if (!process.env.E2E_GEMINI) {
    await expect(face).not.toContainText('Gemini face-forgery read');
    await page.getByTestId('other-engines').locator('button').click();
    await expect(page.getByRole('region', { name: 'Face forensics (no result)' }).locator('ol.engines > li', { hasText: 'Gemini face-forgery read' })).toContainText('INCONCLUSIVE');
    await page.getByTestId('other-engines').locator('button').click();
  }
  for (const name of ['DeepFakeBench face-forgery detector', 'DeepFakeBench EfficientNet-B4', 'DeepFakeBench UCF', 'DeepFakeBench SPSL']) {
    await expect(face.locator('ol.engines > li', { hasText: name })).toHaveCount(1);
  }
  await expect(face).toContainText('share one training set');
  await expect(page.getByRole('region', { name: 'Container metadata' })).toHaveCount(0); // removed engines
  await expect(page.getByRole('region', { name: 'Provenance' })).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(/majority|consensus|\bvotes?\b(?! ?:)/i);
  await face.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(500);
  await shot(page, '04a-face-group');

  // tidy: no blank Confidence field while no engine is calibrated; Layer 1 limitations folded behind an expander
  await expect(page.locator('ol.engines').first()).toBeVisible();
  await expect(page.locator('section.engine-group .conf')).toHaveCount(0);
  await expect(layer1).toContainText('closed-source');
  await expect(layer1).toContainText('In-domain recall');
  await expect(layer1.getByText(/Show all \d+ limitations/)).toBeVisible();
  const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight);
  console.log('PAGE_HEIGHT_PX', pageHeight);

  // removed from the page on the owner's instruction (24 Nov 2026): unseen-content score, media diagnostics, the bottom note
  await expect(page.getByRole('region', { name: 'Unseen-content score' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Media diagnostics' })).toHaveCount(0);
  await expect(page.getByText('There is deliberately no combined score')).toHaveCount(0);

  // run status, audit and downloads (restored from the old UI)
  const runStatus = page.getByRole('region', { name: 'Engine run status' });
  await expect(runStatus).toContainText('engines ran');
  await expect(runStatus).toContainText('Layer 1 unified detector');
  await expect(runStatus).toContainText('SyncNet audio-visual synchrony'); // a real engine now (was unavailable before)
  await expect(runStatus).not.toContainText('Unavailable');
  await expect(runStatus).not.toContainText(/C2PA|Container \/ metadata/);
  await expect(runStatus).not.toContainText('Placeholder, not run');
  await runStatus.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(400);
  await shot(page, '04d-run-status');
  await page.locator('summary', { hasText: 'Sampled frames' }).click(); // collapsed by default
  const frames = page.getByRole('region', { name: 'Sampled frames' });
  await expect(frames).toBeVisible();
  await expect(frames.locator('img').first()).toBeVisible();
  await frames.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await frames.locator('img').evaluateAll((imgs) => imgs.forEach((img) => img.scrollIntoView())); // lazy images load when seen
  await page.waitForFunction(() => [...document.querySelectorAll('section[aria-label="Sampled frames"] img')].every((img) => img.complete && img.naturalWidth > 0), null, { timeout: 15000 });
  await frames.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(600);
  await shot(page, '04f-frames');
  await page.locator('summary', { hasText: 'Audio waveform' }).click();
  const wave = page.getByRole('region', { name: 'Audio waveform' });
  await expect(wave).toBeVisible();
  await wave.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(400);
  await shot(page, '04g-waveform');
  const audit = page.getByRole('region', { name: 'Audit' });
  const expectedSha = crypto.createHash('sha256').update(fs.readFileSync(clip)).digest('hex');
  await expect(audit).toContainText(expectedSha); // the ingestion hash is the real hash of the uploaded file
  await expect(audit).toContainText('Matches the reference build');
  await expect(audit).toContainText('latency');
  await expect(audit).toContainText('5b561418cebbc4940febddc1bc2c7786564049b5a04b2be78a1d8bbe617d50c8');
  await audit.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(400);
  await shot(page, '04e-audit');
  const jsonHref = await page.getByRole('link', { name: 'Download JSON report' }).getAttribute('href');
  const jsonResponse = await page.request.get(jsonHref);
  expect(jsonResponse.ok()).toBeTruthy();
  expect((await jsonResponse.json()).findings.length).toBeGreaterThan(0);
  const pdfResponse = await page.request.get(await page.getByRole('link', { name: /Download PDF \(server copy\)/ }).getAttribute('href'));
  expect(pdfResponse.ok()).toBeTruthy();
  expect(pdfResponse.headers()['content-type']).toContain('application/pdf');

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

test('recorded sample replays a saved real run and is always labelled as one', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.goto('/#analyze');
  await page.waitForTimeout(2500);
  await page.getByRole('button', { name: /Recorded sample/ }).click();
  await expect(page.getByText('Report · recorded sample')).toBeVisible();
  const rows = page.locator('ol.engines > li');
  await expect(rows.first()).toBeVisible();
  const layer1 = page.locator('ol.engines > li', { hasText: 'Layer 1 unified detector' });
  await expect(layer1).toContainText('Limitations of this engine');
  await expect(page.getByRole('region', { name: 'Unseen-content score' })).toHaveCount(0);
  // every row has an (i) button; the groups are dropdowns, open by default; SyncNet sits under Audio forensics
  await expect(page.getByTestId('engine-info')).toHaveCount(await rows.count());
  for (const id of ['group-Face', 'group-FullScene', 'group-Audio']) await expect(page.getByTestId(id)).toHaveAttribute('open', '');
  await expect(page.getByRole('region', { name: 'Audio forensics' })).toContainText('SyncNet audio-visual synchrony');
  await expect(page.getByRole('region', { name: 'Cross-modal (audio-visual)' })).toHaveCount(0);
  await page.getByTestId('group-Face').locator('summary').first().click();
  await expect(page.getByTestId('group-Face')).not.toHaveAttribute('open', '');
  await expect(page.getByTestId('group-Face').locator('summary').first()).toContainText('3 detected · 2 not detected'); // the tally stays visible when closed
  await page.getByTestId('group-Face').locator('summary').first().click();
  // an engine with no result (NVIDIA, no key in this run) is behind the button, not up front
  for (const group of await page.locator('section.engine-group:not([id^="other-"])').all()) await expect(group).not.toContainText('NVIDIA Synthetic Video Detector');
  await page.getByTestId('other-engines').locator('button').click();
  await expect(page.getByTestId('other-engines')).toContainText('NVIDIA Synthetic Video Detector');
  // run status is a dropdown, closed by default, with the count on its summary line
  await expect(page.getByTestId('run-status')).not.toHaveAttribute('open', '');
  await expect(page.getByTestId('run-status').locator('summary')).toContainText('engines ran');
  await page.getByTestId('run-status').locator('summary').click();
  await expect(page.getByTestId('run-status')).toContainText('Time is wall-clock per engine');
  await expect(page.getByText(/^Note:/)).toHaveCount(0);
  // every engine has a description under its (i), and a "+" that opens the details of its result
  const first = page.locator('ol.engines > li').first();
  await first.getByTestId('engine-info').click();
  await expect(first.getByTestId('engine-description')).toBeVisible();
  await expect(first.getByTestId('engine-description')).not.toHaveText('No description is recorded for this engine.');
  await expect(first.getByTestId('engine-more').locator(':scope > summary')).toContainText('Details of this result');
  await expect(first.getByText('Version:')).toBeHidden();
  await first.getByTestId('engine-more').locator(':scope > summary').click();
  await expect(first.getByText('Version:')).toBeVisible();
  await expect(first.getByTestId('engine-more').locator(':scope > summary')).toContainText('Less');
  await first.getByTestId('engine-info').click();
  // the audit is a dropdown, closed by default
  await expect(page.getByTestId('audit')).not.toHaveAttribute('open', '');
  await page.getByTestId('audit').locator('summary').click();
  await expect(page.getByTestId('audit')).toContainText('SHA-256 of the uploaded file');
  // calibration is not reported anywhere on the page (owner decision, 24 Nov 2026), with every row and dropdown open
  for (const info of await page.getByTestId('engine-info').all()) await info.click();
  await expect(page.locator('body')).not.toContainText(/calibrat/i);
  await expect(page.getByText(/^No signals detected by the engines that ran \(uncalibrated\)/)).toHaveCount(0);
  // DeepFakeBench DETECTED vs Layer 1 NOT_DETECTED on this clip: the disagreement is stated, not resolved
  const disagreement = page.getByRole('note', { name: 'Engine disagreement' });
  await expect(disagreement).toContainText('Engines disagree in this domain');
  await expect(disagreement).toContainText('nothing is averaged');
  await expect(disagreement).toContainText('not a vote');
  // families, not engines: the DeepFakeBench models appear as one family
  await expect(disagreement).toContainText('DETECTED: DeepFakeBench models');
  await expect(disagreement).toContainText('Families are listed, not engines');
  await expect(page.getByRole('region', { name: 'Engine run status' })).toContainText('engines ran');
  await expect(page.getByText('Server downloads are available for live analyses only.')).toBeVisible();
  const text = await page.locator('body').innerText();
  expect(text).not.toMatch(/overall (score|verdict)|fused score|authenticity score/i);
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(shots, '06-recorded-sample.png') });
  expect(errors, errors.join('\n')).toEqual([]);
});

test('a corrupt upload ends back on the upload slide with the reason visible', async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'traceframe-e2e-'));
  const corrupt = path.join(dir, 'corrupt.mp4');
  fs.writeFileSync(corrupt, crypto.randomBytes(50_000));
  await page.goto('/#analyze');
  await page.waitForTimeout(2500);
  await page.setInputFiles('input[type=file]', corrupt);
  await page.getByRole('button', { name: /Analyze clip/ }).click();
  const message = page.locator('.toast-error');
  await expect(message).not.toBeEmpty({ timeout: 90000 });
  await expect(page.getByRole('heading', { name: 'Check a clip.' })).toBeInViewport();
  await expect(message).toBeInViewport();
  await expect(message).toContainText('does not look like a video');
  await expect(message).not.toContainText('/Users/');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(shots, '07-corrupt-upload-error.png') });
});

const query = (page) => page.locator('input[placeholder^="e.g."]');
const CONTEXT_NOTE = [/not a detection engine/, /never produces DETECTED/, /weak evidence, not evidence of fabrication/, /non-English and local news/];
const TERMS = [/Headlines and links only/, /no article text is stored or summarised/, /GDELT Project \(https:\/\/www\.gdeltproject\.org\/\)/, /personal, non-commercial/];

// Runs a clip through the real engines but replaces the news result with `context` (and, for the loading/retry states,
// the news job endpoints). Everything else on the page is the real report.
async function withNews(page, { context, news }) {
  await page.route('**/api/v1/analyses/*/results', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), context } });
  });
  if (news) await news(page);
  await page.goto('/#analyze');
  await page.waitForTimeout(2500);
  await page.setInputFiles('input[type=file]', path.resolve(here, '../../demo-clips/3_tts_no_face.mp4'));
  await page.getByRole('button', { name: /Analyze clip/ }).click();
  const panel = page.getByRole('region', { name: 'News context' });
  await page.getByRole('button', { name: 'News context', exact: true }).click({ timeout: 10 * 60 * 1000 });
  await expect(panel).toBeVisible();
  return panel;
}
async function snap(page, panel, name) {
  await panel.scrollIntoViewIfNeeded();
  await page.waitForTimeout(2500);
  await panel.screenshot({ path: path.join(shots, `${name}.png`) });
}
async function noVerdict(panel) {
  await expect(panel.locator('.verdict')).toHaveCount(0); // context never carries a verdict
  for (const re of CONTEXT_NOTE) await expect(panel).toContainText(re);
  for (const re of TERMS) await expect(panel).toContainText(re);
}
const article = (title, source, date, provider_label) => ({ title, url: `https://example.org/${encodeURIComponent(title)}`, source, date, provider_label });
const base = { query: 'deepfake', claim_checks: [], errors: [], tried: [], rate_limited: false, adjudication: { verdict: 'UNVERIFIABLE' } };

test('news panel, RESULTS: provider named in the header and on every article, with article age', async ({ page }) => {
  const when = new Date(Date.now() - 2 * 86400000).toISOString();
  const panel = await withNews(page, { context: { ...base, status: 'RETRIEVED', provider: 'google_news_rss', provider_label: 'Google News', news_source: 'live', news_retrieved_at: new Date().toISOString(), articles: [article('Deepfake law passes', 'The Guardian', when, 'Google News'), article('Deepfake scam warning', 'BBC', when, 'Google News')] } });
  await expect(panel).toContainText('2 articles from Google News for “deepfake”');
  await expect(panel.locator('li a')).toHaveCount(2);
  await expect(panel.locator('li').first()).toContainText('The Guardian · 2 days ago · via Google News');
  await expect(panel).toContainText('fetched live');
  await noVerdict(panel);
  await snap(page, panel, '01-news-results');
});

test('news panel, EMPTY: "the source answered and found no matching articles", provider named, not an error', async ({ page }) => {
  const panel = await withNews(page, { context: { ...base, query: 'xqzvbn qrtplw', status: 'NO_RESULTS', provider: 'google_news_rss', provider_label: 'Google News', news_source: 'live', news_retrieved_at: new Date().toISOString(), articles: [] } });
  await expect(panel).toContainText('The news source answered and found no matching articles (Google News)');
  await expect(panel.getByRole('button', { name: /Retry/ })).toHaveCount(0);
  await expect(panel).not.toContainText(/did not answer/);
  await noVerdict(panel);
  await snap(page, panel, '02-news-empty');
});

test('news panel, FAILED: plain language, providers tried, a Retry button that waits out the queue spacing, no raw errors', async ({ page }) => {
  const panel = await withNews(page, {
    context: { ...base, query: 'deepfake', status: 'FAILED', articles: [], news_source: null, retry_after_s: 4, tried: [{ provider: 'gdelt', label: 'GDELT', status: 'failed', reason: 'rate_limited' }, { provider: 'google_news_rss', label: 'Google News', status: 'failed', reason: 'timeout' }], errors: ['News sources did not answer (rate-limited, timed out). Tried: GDELT, Google News.'] },
  });
  await expect(panel).toContainText('News sources did not answer (rate-limited, timed out). Tried: GDELT, Google News.');
  await expect(panel).toContainText(/Retry in [1-4] s/);
  const button = panel.getByRole('button', { name: /Retry/ });
  await expect(button).toBeDisabled();
  await expect(panel).not.toContainText(/429|ECONN|Please limit|kalev|\/Users\//);
  await snap(page, panel, '03-news-failed');
  await expect(button).toBeEnabled({ timeout: 10000 }); // after the spacing it can be pressed
  await noVerdict(panel);
});

test('news panel, LOADING then RESULTS: elapsed seconds and the provider being tried, then the answer', async ({ page }) => {
  let polls = 0;
  const panel = await withNews(page, {
    context: { ...base, status: 'PENDING', job_id: 'n-test-1', articles: [] },
    news: (p) => p.route('**/api/v1/news/n-test-1', async (route) => {
      polls += 1;
      if (polls < 4) return route.fulfill({ json: { id: 'n-test-1', query: 'deepfake', state: 'running', current_provider: polls < 2 ? 'GDELT' : 'Google News', tried: polls < 2 ? [] : [{ provider: 'gdelt', label: 'GDELT', status: 'failed', reason: 'rate_limited', ms: 12000 }], result: null } });
      return route.fulfill({ json: { id: 'n-test-1', query: 'deepfake', state: 'done', tried: [], result: { status: 'ok', provider: 'google_news_rss', provider_label: 'Google News', articles: [article('Found it', 'BBC', new Date().toISOString(), 'Google News')], fetched_at: new Date().toISOString(), source: 'live', age_days: 0, tried: [], retry_after_s: 0, message: null } } });
    }),
  });
  await expect(panel).toContainText(/Searching the news… \d+ s, trying (GDELT|Google News)/);
  await snap(page, panel, '04-news-loading');
  await expect(panel).toContainText('1 article from Google News for “deepfake”', { timeout: 15000 });
  await expect(panel.locator('li a')).toHaveCount(1);
  await noVerdict(panel);
});

test('news panel, STALE: older cached results are labelled "cached N days ago — live sources unavailable", never as live', async ({ page }) => {
  const old = new Date(Date.now() - 9 * 86400000).toISOString();
  const panel = await withNews(page, { context: { ...base, query: 'nancy reagan', status: 'RETRIEVED', provider: 'gdelt', provider_label: 'GDELT', news_source: 'stale-cache', age_days: 9, news_retrieved_at: old, articles: [article('Old story', 'example.org', old, 'GDELT')] } });
  await expect(panel).toContainText('Cached 9 days ago (GDELT) — live sources unavailable');
  await expect(panel).toContainText('older results, not a live search');
  await expect(panel).not.toContainText('fetched live');
  await expect(panel.locator('li a')).toHaveCount(1);
  await noVerdict(panel);
  await snap(page, panel, '05-news-stale');
});

test('news panel, REAL cached answer through the real API (no mocks)', async ({ page }) => {
  await page.goto('/#analyze');
  await page.waitForTimeout(2500);
  await page.setInputFiles('input[type=file]', path.resolve(here, '../../demo-clips/3_tts_no_face.mp4'));
  await query(page).fill('Football Manchester United');
  await page.getByRole('button', { name: /Analyze clip/ }).click();
  const panel = page.getByRole('region', { name: 'News context' });
  await page.getByRole('button', { name: 'News context', exact: true }).click({ timeout: 10 * 60 * 1000 });
  await expect(panel).toBeVisible();
  await expect(panel).toContainText(/6 articles from GDELT for “Football Manchester United”/, { timeout: 30000 });
  await expect(panel.locator('li a[href^="http"]')).toHaveCount(6);
  await noVerdict(panel);
});

test('news panel, no query entered: the panel is absent, not an empty box', async ({ page }) => {
  await page.route('**/api/v1/analyses/*/results', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), context: { status: 'NOT_REQUESTED', query: '', articles: [], claim_checks: [], errors: [] } } });
  });
  await page.goto('/#analyze');
  await page.waitForTimeout(2500);
  await page.setInputFiles('input[type=file]', path.resolve(here, '../../demo-clips/3_tts_no_face.mp4'));
  await page.getByRole('button', { name: /Analyze clip/ }).click();
  await expect(page.locator('ol.engines > li').first()).toBeVisible({ timeout: 10 * 60 * 1000 });
  await expect(page.getByRole('region', { name: 'News context' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'News context', exact: true })).toHaveCount(0);
});

test('1080p: the summary line and every engine verdict are above the fold, with the whole page far shorter than before', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/#analyze');
  await page.waitForTimeout(2500);
  await page.getByRole('button', { name: /Recorded sample/ }).click();
  await expect(page.locator('ol.engines > li').first()).toBeVisible();
  await page.waitForTimeout(3000);
  await expect(page.getByText(/^Signals detected in two domains \(face-visual, audio\)/)).toBeInViewport();
  const rows = page.locator('ol.engines > li');
  const n = await rows.count();
  const offscreen = [];
  for (let i = 0; i < n; i++) {
    const row = rows.nth(i);
    const verdict = (await row.locator('.verdict').innerText()).trim();
    const box = await row.locator(':scope > details > summary').boundingBox();
    if (box.y + box.height > 1080) offscreen.push(`${await row.locator('.t-h2xs').first().innerText()} (${verdict}) at y=${Math.round(box.y + box.height)}`);
  }
  expect(offscreen, 'engine verdicts below the fold').toEqual([]);
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  console.log('PAGE_HEIGHT_1080P', height);
  expect(height).toBeLessThan(5000);
  // every NOT DETECTED from a non-calibrated engine carries an inline caveat on its COLLAPSED row
  for (let i = 0; i < n; i++) {
    const row = rows.nth(i);
    if ((await row.locator('.verdict').innerText()).trim() === 'NOT DETECTED') {
      await expect(row.locator(':scope > details > summary'), `row ${i}`).toContainText(/(weak evidence|not a clearance), see limitations/);
    }
  }
  await page.screenshot({ path: path.join(shots, 'fold-1080p.png') });
  await page.screenshot({ path: path.join(shots, 'full-page-1080p.png'), fullPage: true });
});

test('context tier: invisible by default; with the flag on, a privacy disclosure and a non-reproducible audit block appear', async ({ page }) => {
  await page.goto('/#analyze');
  await page.waitForTimeout(2500);
  await expect(page.getByRole('note', { name: 'Privacy disclosure' })).toHaveCount(0);

  await page.route('**/api/v1/limits', async (route) => {
    const body = await (await route.fetch()).json();
    await route.fulfill({ json: { ...body, context_tier: { enabled: true, disclosure: 'The optional context tier is switched on for this server. If you analyse a clip, sampled video frames would be sent to an external AI provider.' } } });
  });
  await page.route('**/api/v1/analyses/*/results', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, context_tier: { provider: 'stub', model_id: 'stub-context-model-0 (canned response, no network)', prompt: 'Describe the clip.', response: 'STUB RESPONSE (canned)', created_at: '2026-10-31T00:00:00Z', error: null, reproducible: false, marker: 'NOT part of the reproducible forensic record: the output of an AI model can differ every time it is run and cannot be re-verified from the file.' } } });
  });
  await page.reload();
  await page.waitForTimeout(2500);
  const disclosure = page.getByRole('note', { name: 'Privacy disclosure' });
  await expect(disclosure).toContainText('frames would be sent to an external AI provider');
  await page.setInputFiles('input[type=file]', path.resolve(here, '../../demo-clips/3_tts_no_face.mp4'));
  await page.getByRole('button', { name: /Analyze clip/ }).click();
  const audit = page.getByRole('region', { name: 'Audit' });
  await expect(audit).toBeVisible({ timeout: 10 * 60 * 1000 });
  const block = page.getByRole('group', { name: 'Non-reproducible context output' });
  await expect(block).toContainText('NOT part of the reproducible forensic record');
  await expect(block).toContainText('stub-context-model-0');
  await expect(block).toContainText('Describe the clip.');
  await expect(block).toContainText('STUB RESPONSE');
  // never a verdict: the engine rows are unchanged and no row belongs to the tier
  await expect(page.locator('ol.engines > li', { hasText: 'stub' })).toHaveCount(0);
  await block.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  await block.screenshot({ path: path.join(shots, '10-context-tier-audit.png') });
});
