import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Opt-in AI headline summary. The model is mocked at the network edge (no live LLM in tests); the engines are real.
const here = path.dirname(fileURLToPath(import.meta.url));
const shots = path.resolve(here, '../../docs/screenshots', process.env.E2E_SHOTS_DATE || '2026-11-01');
fs.mkdirSync(shots, { recursive: true });

const article = (title, source) => ({ title, url: `https://example.org/${encodeURIComponent(title)}`, source, date: new Date(Date.now() - 86400000).toISOString(), provider_label: 'Google News' });
const context = { query: 'FIFA president slaps Lamine Yamal', claim_checks: [], errors: [], tried: [], rate_limited: false, adjudication: { verdict: 'UNVERIFIABLE' }, status: 'RETRIEVED', provider: 'google_news_rss', provider_label: 'Google News', news_source: 'live', news_retrieved_at: new Date().toISOString(), articles: [article('FIFA president and Lamine Yamal in ceremony row', 'a.test'), article('Manchester United win again', 'b.test'), article('Border seizure of fake banknotes', 'c.test')] };
const audit = { provider: 'ollama', model: 'qwen2.5:3b-instruct', timestamp: '2026-11-01T10:00:00.000Z', systemPrompt: 'SYSTEM PROMPT TEXT', userPrompt: 'USER PROMPT TEXT', rawResponse: '{"relevance":"partially_relevant"}', validation: { ok: true, errors: [] }, note: 'NOT part of the reproducible forensic record' };
const okOut = { status: 'ok', result: { relevance: 'partially_relevant', matched: [1], summary: 'One headline mentions a FIFA president and Lamine Yamal [1]. The other results concern football and a border seizure [2][3].', gaps: 'The headlines do not describe the event itself.' }, audit };

async function open(page, { flag = true, provider = 'ollama', summary }) {
  await page.route('**/api/v1/limits', async (route) => {
    const r = await route.fetch();
    const body = await r.json();
    const { news_summary: _real, ...without } = body; // the running stack may have the flag on: flag-off tests must not see it
    await route.fulfill({ response: r, json: flag ? { ...without, news_summary: { enabled: true, provider, model: 'm' } } : without });
  });
  await page.route('**/api/v1/analyses/*/results', async (route) => {
    const r = await route.fetch();
    await route.fulfill({ response: r, json: { ...(await r.json()), context } });
  });
  if (summary) await page.route('**/api/v1/news/summary', summary);
  await page.goto('/#analyze');
  await page.waitForTimeout(2500);
  await page.setInputFiles('input[type=file]', path.resolve(here, '../../demo-clips/3_tts_no_face.mp4'));
  await page.getByRole('button', { name: /Analyze clip/ }).click();
  const panel = page.getByRole('region', { name: 'News context' });
  await page.getByRole('button', { name: 'News context', exact: true }).click({ timeout: 10 * 60 * 1000 });
  await expect(panel).toBeVisible();
  return panel;
}
const snap = async (page, panel, name) => { await panel.scrollIntoViewIfNeeded(); await page.waitForTimeout(800); await panel.screenshot({ path: path.join(shots, `summary-${name}.png`) }); };

test('flag off: no button, no disclosure, no summary request', async ({ page }) => {
  let hit = 0;
  page.on('request', (r) => { if (r.url().includes('/news/summary')) hit++; });
  const panel = await open(page, { flag: false });
  await expect(panel).toContainText('3 articles from Google News');
  await expect(page.getByRole('button', { name: 'Summarise with AI' })).toHaveCount(0);
  await expect(panel).not.toContainText(/AI-generated|Sends your search text/);
  expect(hit).toBe(0);
  await page.setViewportSize({ width: 1920, height: 1080 });
  console.log('PAGE_HEIGHT flag off', await page.evaluate(() => document.documentElement.scrollHeight));
  await expect(page.locator('ol.engines > li').first()).toBeVisible();
});

test('summary OK: neutral chip, citations jump to the article, footer, audit panel, no click no call', async ({ page }) => {
  let calls = 0; let body;
  const panel = await open(page, { provider: 'anthropic', summary: async (route) => { calls++; body = route.request().postDataJSON(); await route.fulfill({ json: okOut }); } });
  const button = page.getByRole('button', { name: 'Summarise with AI' });
  await expect(button).toBeVisible();
  await expect(panel).toContainText('Sends your search text and these 3 headlines to Anthropic. No video, frames or transcript are sent.');
  expect(calls).toBe(0);
  await button.click();
  const box = page.getByTestId('news-summary');
  await expect(box).toContainText('AI-generated summary of headlines — not part of the forensic record');
  await expect(page.getByTestId('relevance-chip')).toHaveText('Related headlines only — none reports the claim');
  await expect(box).toContainText('It does not verify any claim and says nothing about the video.');
  await expect(box).toContainText('Not covered by these headlines');
  expect(calls).toBe(1);
  expect(Object.keys(body).sort()).toEqual(['articles', 'query']);
  expect(Object.keys(body.articles[0]).sort()).toEqual(['date', 'source', 'title']);
  await expect(box.locator('.verdict')).toHaveCount(0);
  const chipColor = await page.getByTestId('relevance-chip').evaluate((e) => getComputedStyle(e).backgroundColor);
  expect(chipColor).toMatch(/rgba\(0, 0, 0, 0\)|transparent/); // neutral: no green or red fill
  await box.getByRole('button', { name: 'Show headline 2' }).click();
  await expect(page.locator('#news-article-2')).toHaveAttribute('data-highlight', 'true');
  await page.getByTestId('summary-audit').locator('summary').click();
  await expect(page.getByTestId('summary-audit')).toContainText('SYSTEM PROMPT TEXT');
  await expect(page.getByTestId('summary-audit')).toContainText('NOT part of the reproducible forensic record');
  await page.setViewportSize({ width: 1920, height: 1080 });
  console.log('PAGE_HEIGHT flag on, summary open', await page.evaluate(() => document.documentElement.scrollHeight));
  await snap(page, panel, 'ok');
});

test('Ollama disclosure says nothing leaves the computer', async ({ page }) => {
  const panel = await open(page, { provider: 'ollama' });
  await expect(panel).toContainText('Runs on this computer. Nothing leaves it.');
});

test('loading state', async ({ page }) => {
  const panel = await open(page, { summary: async (route) => { await new Promise((r) => setTimeout(r, 4000)); await route.fulfill({ json: okOut }); } });
  await page.getByRole('button', { name: 'Summarise with AI' }).click();
  await expect(page.getByTestId('news-summary')).toContainText('Summarising the headlines…');
  await snap(page, panel, 'loading');
});

for (const [name, out, text] of [
  ['unconfigured', { status: 'unconfigured', message: 'No summariser is configured', audit }, 'No summariser is configured'],
  ['failed', { status: 'failed', message: 'The summariser did not answer. Try again later.', audit: { ...audit, validation: { ok: false, errors: ['provider error: timed out'] } } }, 'The summariser did not answer'],
  ['rejected', { status: 'failed', rejected: true, message: 'The summary could not be verified and is not shown', audit: { ...audit, rawResponse: 'The clip is fake.', validation: { ok: false, errors: ['not valid JSON'] } } }, 'The summary could not be verified and is not shown'],
]) {
  test(`${name} state: plain language, no model text shown`, async ({ page }) => {
    const panel = await open(page, { summary: (route) => route.fulfill({ json: out }) });
    await page.getByRole('button', { name: 'Summarise with AI' }).click();
    const box = page.getByTestId('news-summary');
    await expect(box).toContainText(text);
    await expect(box).not.toContainText('AI-generated summary of headlines');
    await expect(box).not.toContainText(/The clip is fake|\/Users\/|Error:/);
    await snap(page, panel, name);
  });
}

// Local model (Ollama): what the panel says before and after the click, in plain words.
for (const [name, status, text] of [
  ['warming', { state: 'warming', message: 'Warming the local model. The first use after a start can take a minute or two.' }, 'Warming the local model'],
  ['not running', { state: 'not_running', message: 'The local AI (Ollama) is not running. Start it with `ollama serve`, then try again.' }, 'Ollama) is not running'],
  ['model missing', { state: 'model_missing', message: 'The local AI model qwen2.5:7b-instruct has not been downloaded. Run `ollama pull qwen2.5:7b-instruct`, then try again.' }, 'ollama pull qwen2.5:7b-instruct'],
]) {
  test(`local model ${name}: the panel says so before any click`, async ({ page }) => {
    await page.route('**/api/v1/news/summary/status', (route) => route.fulfill({ json: { provider: 'ollama', model: 'm', ...status } }));
    await open(page, { provider: 'ollama' });
    await expect(page.getByTestId('model-status')).toContainText(text);
  });
}

for (const [reason, message] of [
  ['loading', 'The local AI model is still loading into memory (the first use after a start can take a minute or two). Try again shortly.'],
  ['timeout', 'The local AI model took longer than 30 seconds to answer. Try again.'],
]) {
  test(`failure reason "${reason}" is shown in words, not as a generic error`, async ({ page }) => {
    await open(page, { provider: 'ollama', summary: (route) => route.fulfill({ json: { status: 'failed', reason, message, audit: { ...audit, validation: { ok: false, errors: [`provider error: ${message}`] } } } }) });
    await page.route('**/api/v1/news/summary/status', (route) => route.fulfill({ json: { provider: 'ollama', model: 'm', state: 'idle', message: '' } }));
    await page.getByRole('button', { name: 'Summarise with AI' }).click();
    await expect(page.getByTestId('news-summary')).toContainText(message);
    await expect(page.getByTestId('news-summary')).not.toContainText('did not answer. Try again later');
  });
}

test('guard override: chip says cannot tell, names the terms, keeps the validated summary and the automatic-check line', async ({ page }) => {
  const note = "Automatic check: these headlines share the terms fifa, yamal with your search, so 'no related headlines' is not shown.";
  const guarded = { ...okOut, result: { relevance: 'cannot_tell', matched: [], summary: 'None of the headlines mention a slap [1][2][3].', gaps: 'No slap is reported.', guard: { override: 'none_found -> cannot_tell', original: 'none_found', terms: ['fifa', 'yamal'], note } }, audit: { ...audit, guard: { applied: true, originalModelValue: 'none_found', sharedTerms: ['fifa', 'yamal'] } } };
  const panel = await open(page, { summary: (route) => route.fulfill({ json: guarded }) });
  await page.getByRole('button', { name: 'Summarise with AI' }).click();
  await expect(page.getByTestId('relevance-chip')).toHaveText('Cannot tell — headlines share terms with your search');
  await expect(page.getByTestId('guard-note')).toHaveText(note);
  await expect(page.getByTestId('news-summary')).toContainText('None of the headlines mention a slap');
  await expect(page.getByTestId('news-summary')).not.toContainText('No related headlines');
  await page.getByTestId('summary-audit').locator('summary').click();
  await expect(page.getByTestId('summary-audit')).toContainText('Overrode the model value "none_found"');
  const dir = path.join(path.dirname(shots), '2026-11-03');
  fs.mkdirSync(dir, { recursive: true });
  await panel.scrollIntoViewIfNeeded();
  await panel.screenshot({ path: path.join(dir, 'summary-guard-override.png') });
});

test('news context opens as a window: launcher status, divider between articles and the AI button, closes with Esc, X and backdrop', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, { summary: (route) => route.fulfill({ json: okOut }) });
  const dialog = page.getByRole('dialog', { name: 'News context window' });
  const launcher = page.getByRole('button', { name: 'News context', exact: true });
  await expect(dialog).toBeVisible();
  // the divider sits below the last article and above the AI button
  const lastArticle = await dialog.locator('li').last().boundingBox();
  const divider = await page.getByTestId('articles-divider').boundingBox();
  const button = await dialog.getByRole('button', { name: 'Summarise with AI' }).boundingBox();
  expect(divider.y).toBeGreaterThanOrEqual(lastArticle.y + lastArticle.height);
  expect(button.y).toBeGreaterThanOrEqual(divider.y);
  const dir = path.join(path.dirname(shots), '2026-11-03');
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(dir, 'news-window-desktop.png') });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(launcher).toBeFocused();
  await expect(page.getByTestId('news-launch')).toContainText('3 articles found');
  await page.screenshot({ path: path.join(dir, 'news-launcher.png') });
  await launcher.click();
  await page.getByRole('button', { name: 'Close news context' }).click();
  await expect(dialog).toBeHidden();
  await launcher.click();
  await page.mouse.click(10, 10); // the backdrop
  await expect(dialog).toBeHidden();
  // state survives closing: a summary is still there on reopening
  await launcher.click();
  await dialog.getByRole('button', { name: 'Summarise with AI' }).click();
  await expect(dialog).toContainText('AI-generated summary of headlines');
  await page.keyboard.press('Escape');
  await launcher.click();
  await expect(dialog).toContainText('AI-generated summary of headlines');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: path.join(dir, 'news-window-mobile.png') });
});

test('stub provider output is labelled as canned text and cites an existing headline', async ({ page }) => {
  const stub = { ...okOut, result: { relevance: 'cannot_tell', matched: [], summary: 'STUB RESPONSE (canned, no AI model was called): the first listed headline is shown only as a placeholder [1].', gaps: 'A stub does not read the headlines, so it covers nothing.' }, audit: { ...audit, provider: 'stub' } };
  const panel = await open(page, { provider: 'stub', summary: (route) => route.fulfill({ json: stub }) });
  await page.getByRole('button', { name: 'Summarise with AI' }).click();
  await expect(page.getByTestId('stub-label')).toHaveText('STUB: canned text, not a real summary');
  await page.getByTestId('news-summary').getByRole('button', { name: 'Show headline 1' }).click();
  await expect(page.locator('#news-article-1')).toHaveAttribute('data-highlight', 'true');
  await snap(page, panel, 'stub');
});
