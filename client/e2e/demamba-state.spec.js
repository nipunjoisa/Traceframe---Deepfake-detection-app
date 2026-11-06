import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Engine-status panel line for DeMamba, in whichever mode the stack runs (E2E_DEMAMBA_OFF=1 when started with DEMAMBA_ENABLED=0; on by default since the 3 Nov 2026 owner decision).
const here = path.dirname(fileURLToPath(import.meta.url));
const shots = path.resolve(here, '../../docs/screenshots', process.env.E2E_SHOTS_DATE || '2026-11-03');
fs.mkdirSync(shots, { recursive: true });

test('engine-status panel shows DeMamba live by default (or turned off by DEMAMBA_ENABLED=0)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#analyze');
  const sum = page.locator('summary', { hasText: /engines live/ });
  await expect(sum).toBeVisible({ timeout: 20000 });
  await sum.click();
  const line = page.locator('li', { hasText: 'DeMamba' }).first();
  await expect(line).toBeVisible();
  if (!process.env.E2E_DEMAMBA_OFF) await expect(line).toContainText(/Live/);
  else {
    await expect(line).toContainText('Turned off');
    await expect(line).toContainText('DEMAMBA_ENABLED=0');
  }
  await sum.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(shots, process.env.E2E_DEMAMBA_OFF ? 'demamba-status-off.png' : 'demamba-status-on.png') });
});
