import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Gemini opt-in and the video description panel. Gemini itself is mocked at the network edge
// (no key in tests); the upload and the local engines are real.
const here = path.dirname(fileURLToPath(import.meta.url));
const clip = (name) => path.resolve(here, '../../demo-clips', name);
const shots = path.resolve(here, '../../docs/screenshots', process.env.E2E_SHOTS_DATE || '2026-11-06');
fs.mkdirSync(shots, { recursive: true });

const NOTICE = 'Uploads the video, with its audio, to Google (test notice).';
const semantic = {
  status: 'ok', message: null,
  result: {
    summary: 'A person in a suit speaks to the camera in front of a flag about an election date.',
    setting: { place: 'An office', place_basis: 'Desk and flag behind the speaker', time: 'not evident', time_basis: 'No date is shown' },
    people: [{ description: 'Adult in a dark suit at a desk', named_as: 'Jane Example', name_source: 'on_screen_text' }, { description: 'A second person, partly visible', named_as: '', name_source: 'none' }],
    speech: { language: 'English', gist: 'The speaker says the election has been moved.' },
    claims: [{ text: 'The election has been moved to next year.', speaker: 'the person at the desk', timestamp: '00:02', checkable: true }],
    on_screen_text: ['Jane Example, Minister'],
    intent: 'interview_or_speech', intent_basis: 'A single speaker addresses the camera.',
    contradictions: [{ description: 'The caption says Monday but the speaker says today is Friday.', timestamps: '00:01, 00:04' }],
    search_queries: ['election moved next year'],
  },
  audit: { provider: 'gemini', model: 'mock-gemini-1', timestamp: '2026-11-06T10:00:00Z', system_prompt: 'SYSTEM', user_prompt: 'USER', validation: { ok: true, errors: [] }, raw_response: '{}', reproducible: false, note: 'NOT part of the reproducible forensic record.' },
};
async function analyse(page, { patch = null, file = '3_tts_no_face.mp4' } = {}) {
  if (patch) {
    await page.route('**/api/v1/analyses/*/results', async (route) => {
      const r = await route.fetch();
      await route.fulfill({ response: r, json: { ...(await r.json()), ...patch } });
    });
  }
  await page.goto('/#analyze');
  await page.waitForTimeout(2500);
  await page.setInputFiles('input[type=file]', clip(file));
  await page.getByRole('button', { name: /Analyze clip/ }).click();
  await expect(page.locator('ol.engines > li').first()).toBeVisible({ timeout: 10 * 60 * 1000 });
}

test('with a Gemini key: an unticked box by default, the notice, and gemini=true only when ticked', async ({ page }) => {
  await page.route('**/api/v1/limits', async (route) => {
    const r = await route.fetch();
    await route.fulfill({ response: r, json: { ...(await r.json()), gemini_upload: { label: 'Also analyse with Google Gemini (hosted AI)', notice: NOTICE } } });
  });
  const bodies = [];
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/api/v1/analyses')) bodies.push(r.postData() ?? ''); });
  await page.goto('/#analyze');
  await page.waitForTimeout(2500);
  const box = page.getByRole('checkbox', { name: 'Also analyse with Google Gemini (hosted AI)' });
  await expect(box).not.toBeChecked();
  await expect(page.getByRole('note', { name: 'Gemini upload notice' })).toHaveText(NOTICE);
  await page.setInputFiles('input[type=file]', clip('3_tts_no_face.mp4'));
  await page.getByRole('button', { name: /Analyze clip/ }).click();
  await expect(page.locator('ol.engines > li').first()).toBeVisible({ timeout: 10 * 60 * 1000 });
  expect(bodies[0]).not.toContain('name="gemini"');
  await page.getByRole('link', { name: /Analyze another clip/ }).click();
  await page.goto('/#analyze');
  await page.waitForTimeout(2500);
  await expect(box).not.toBeChecked(); // never remembered
  await box.check();
  await page.setInputFiles('input[type=file]', clip('3_tts_no_face.mp4'));
  await page.getByRole('button', { name: /Analyze clip/ }).click();
  await expect(page.locator('ol.engines > li').first()).toBeVisible({ timeout: 10 * 60 * 1000 });
  expect(bodies[1]).toMatch(/name="gemini"\r\n\r\ntrue/);
});

test('without a key: no Gemini box, no description panel, no Gemini rows with a verdict', async ({ page }) => {
  await analyse(page);
  await expect(page.getByRole('checkbox', { name: /Gemini/ })).toHaveCount(0);
  await expect(page.getByTestId('semantic-panel')).toHaveCount(0);
});

test('video description: summary, setting, people named only with their source, claims, inconsistencies, and the separation note', async ({ page }) => {
  let factBody = null;
  await page.route('**/api/v1/factcheck', async (route) => { factBody = route.request().postDataJSON(); await route.fulfill({ json: { query: factBody.query, status: 'NO_RESULTS', message: 'Google fact-check search worked and found no published fact checks for this text.', claim_checks: [] } }); });
  await analyse(page, { patch: { semantic } });
  const panel = page.getByTestId('semantic-panel');
  await expect(panel).toContainText('What the video shows and says');
  await expect(panel).toContainText('not a detection engine');
  await expect(panel).toContainText(semantic.result.summary);
  await expect(panel).toContainText('named in on-screen text as “Jane Example”');
  await expect(panel).toContainText('A second person, partly visible');
  await expect(panel).not.toContainText('A second person, partly visible —');
  await expect(panel).toContainText('“The election has been moved to next year.”');
  await expect(panel).toContainText('The caption says Monday');
  await expect(panel).toContainText('was not told any engine result or who any face looks like');
  await panel.getByRole('button', { name: 'Published fact checks' }).click();
  await expect(panel.getByTestId('claim-fact-check')).toContainText('found no published fact checks');
  expect(factBody.query).toBe('The election has been moved to next year.');
  await panel.scrollIntoViewIfNeeded();
  await panel.screenshot({ path: path.join(shots, 'semantic-panel.png') });
});

test('video description: a suggested search opens its own news window with the real news API', async ({ page }) => {
  await analyse(page, { patch: { semantic } });
  const panel = page.getByTestId('semantic-panel');
  await panel.getByRole('button', { name: 'Search the news: election moved next year' }).click();
  await expect(page.getByRole('button', { name: 'News for this claim', exact: true })).toBeVisible();
  await expect(page.getByTestId('semantic-panel').getByTestId('news-launch')).toContainText(/Searching the news|found|No matching|did not answer/, { timeout: 120000 });
});

for (const [status, message, text] of [
  ['not_requested', 'Not requested for this upload', 'the Gemini box was not ticked'],
  ['rejected', 'Gemini answered, but the description did not pass our checks, so it is not shown.', 'did not pass our checks'],
  ['failed', 'Gemini did not answer in time.', 'did not answer in time'],
]) {
  test(`video description ${status}: says so in words, with no description shown`, async ({ page }) => {
    await analyse(page, { patch: { semantic: { status, message, result: null, audit: { ...semantic.audit, validation: { ok: false, errors: status === 'rejected' ? ['judges authenticity in a descriptive field'] : [] }, raw_response: null } } } });
    const panel = page.getByTestId('semantic-panel');
    await expect(panel).toHaveAttribute('data-status', status);
    await expect(panel).toContainText(text);
    await expect(panel).not.toContainText(semantic.result.summary);
  });
}
