import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const clip = path.resolve(here, '../../demo-clips/3_tts_no_face.mp4');
const shots = path.resolve(here, '../../docs/screenshots/2026-10-30', process.env.E2E_SHOTS_SUBDIR || 'phase6');
fs.mkdirSync(shots, { recursive: true });

const openRecorded = async (page) => {
  await page.goto('/#analyze');
  await page.waitForTimeout(2500);
  await page.getByRole('button', { name: /Recorded sample/ }).click();
  await expect(page.locator('ol.engines > li').first()).toBeVisible();
  await page.waitForTimeout(1500);
};

// Elements that stick out past the right edge of the viewport (excluding the decorative canvas).
const overflowing = (page) => page.evaluate(() => {
  const w = document.documentElement.clientWidth;
  return [...document.querySelectorAll('body *')]
    .filter((el) => el.tagName !== 'CANVAS' && el.tagName !== 'SVG' && el.getClientRects().length)
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter(({ r }) => r.width > 0 && r.right > w + 1)
    .slice(0, 8)
    .map(({ el, r }) => `${el.tagName}.${String(el.className).slice(0, 30)} right=${Math.round(r.right)} w=${w}`);
});

for (const [name, size] of [['phone', { width: 390, height: 844 }], ['tablet', { width: 768, height: 1024 }]]) {
  test(`${name} ${size.width}x${size.height}: no horizontal scroll, no overlap, readable cards, theme toggle reachable`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto('/#analyze');
    await page.waitForTimeout(2500);
    await page.screenshot({ path: path.join(shots, `m-${name}-upload.png`) });
    expect(await overflowing(page), 'upload slide overflows').toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    await openRecorded(page);
    await page.screenshot({ path: path.join(shots, `m-${name}-results.png`) });
    expect(await overflowing(page), 'results overflow').toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    // each one-line engine row: name block and verdict do not overlap, and the verdict is inside the viewport
    const clash = await page.locator('ol.engines > li > details > summary').evaluateAll((sums) => sums.flatMap((s) => {
      const [left, right] = s.children;
      const a = left.getBoundingClientRect(), b = right.getBoundingClientRect();
      const overlap = a.right > b.left + 1 && a.left < b.right - 1 && a.bottom > b.top + 1 && a.top < b.bottom - 1;
      return overlap || b.right > innerWidth + 1 ? [s.innerText.slice(0, 50)] : [];
    }));
    expect(clash, 'row name/verdict overlap').toEqual([]);

    // expanded card stays inside the viewport and text is not tiny
    const first = page.locator('ol.engines > li > details > summary').first();
    await first.click();
    await page.waitForTimeout(400);
    const tiny = await page.locator('ol.engines > li').first().evaluate((li) => [...li.querySelectorAll('p, li, span, summary')]
      .filter((el) => el.innerText?.trim() && getComputedStyle(el).display !== 'none')
      .map((el) => parseFloat(getComputedStyle(el).fontSize)).filter((px) => px < 11));
    expect(tiny, 'font sizes under 11px').toEqual([]);
    await page.locator('ol.engines > li').first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(shots, `m-${name}-card-expanded.png`) });

    // theme toggle is on screen, big enough to tap, and works
    const toggle = page.getByRole('button', { name: /Switch to (light|dark) mode/ });
    await toggle.scrollIntoViewIfNeeded();
    await expect(toggle).toBeInViewport();
    const box = await toggle.boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(24);
    expect(box.height).toBeGreaterThanOrEqual(24);
    const before = await page.evaluate(() => document.documentElement.dataset.theme);
    await toggle.click();
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).not.toBe(before);
    await page.screenshot({ path: path.join(shots, `m-${name}-light.png`) });
  });
}

// A still field returns the same pixels; a moving one does not.
const canvasFrames = async (page) => {
  const canvas = page.locator('canvas#stage');
  const a = await canvas.screenshot();
  await page.waitForTimeout(1500);
  const b = await canvas.screenshot();
  return Buffer.compare(a, b);
};

test('prefers-reduced-motion stops the WebGL particle field (and it moves without the preference)', async ({ browser }) => {
  const moving = await browser.newContext({ reducedMotion: 'no-preference', viewport: { width: 1280, height: 720 } });
  const p1 = await moving.newPage();
  await p1.goto('/#analyze');
  await p1.waitForTimeout(5000); // past the 3.2 s assemble animation
  expect(await canvasFrames(p1), 'control: the field animates by default').not.toBe(0);
  await moving.close();

  const still = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1280, height: 720 } });
  const p2 = await still.newPage();
  await p2.goto('/#analyze');
  await p2.waitForTimeout(2000);
  expect(await canvasFrames(p2), 'reduced motion: the field is a still image').toBe(0);
  // still renders on theme change
  await p2.getByRole('button', { name: /Switch to light mode/ }).click();
  await p2.waitForTimeout(500);
  expect(await canvasFrames(p2)).toBe(0);
  await p2.screenshot({ path: path.join(shots, 'm-reduced-motion.png') });
  await still.close();
});

test('keyboard only: reach the upload, start analysis, expand an engine, download the PDF', async ({ page }) => {
  const reached = [];
  const active = () => page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return null;
    const cs = getComputedStyle(el);
    return { tag: el.tagName, text: (el.innerText || el.getAttribute('aria-label') || el.getAttribute('type') || '').trim().slice(0, 60), outline: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0, shadow: cs.boxShadow !== 'none' };
  });
  const tabUntil = async (test, label, max = 60) => {
    for (let i = 0; i < max; i++) {
      await page.keyboard.press('Tab');
      const a = await active();
      if (a && test(a)) { reached.push(`${label}: ${a.tag} "${a.text}" focus-visible=${a.outline || a.shadow}`); return a; }
    }
    reached.push(`${label}: UNREACHABLE within ${max} tabs`);
    return null;
  };

  await page.goto('/#analyze');
  await page.waitForTimeout(2500);
  const fileInput = await tabUntil((a) => a.tag === 'INPUT' && /Choose a video clip/.test(a.text), 'upload (file input)');
  expect(fileInput, reached.join('\n')).not.toBeNull();
  await page.setInputFiles('input[type=file]', clip); // the OS file picker itself is outside keyboard scope
  await expect(page.locator('video.drop-preview')).toBeVisible();
  const go = await tabUntil((a) => /Analyze clip/i.test(a.text), 'start analysis button');
  expect(go, reached.join('\n')).not.toBeNull();
  await page.keyboard.press('Enter');

  await expect(page.locator('ol.engines > li').first()).toBeVisible({ timeout: 10 * 60 * 1000 });
  await page.waitForTimeout(2000);
  const summary = await tabUntil((a) => a.tag === 'SUMMARY' && /Layer 1/.test(a.text), 'engine row (Layer 1) summary', 80);
  expect(summary, reached.join('\n')).not.toBeNull();
  const row = page.locator('ol.engines > li', { hasText: 'Layer 1 unified detector' });
  await page.keyboard.press('Enter');
  await expect(row.getByText('Limitations of this engine')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(row.getByText('Limitations of this engine')).toBeHidden();
  reached.push('engine row: Enter opens and Space closes');

  const pdf = await tabUntil((a) => /Download PDF report/i.test(a.text), 'PDF button', 200);
  expect(pdf, reached.join('\n')).not.toBeNull();
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.keyboard.press('Enter')]);
  expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  reached.push(`PDF downloaded: ${download.suggestedFilename()}`);
  console.log('KEYBOARD PATH\n' + reached.join('\n'));
});
