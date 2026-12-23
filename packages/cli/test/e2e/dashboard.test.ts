import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startUi } from '../../src/ui-server.ts';

const root = path.resolve(import.meta.dirname, '../../../..');
let work: string;
let ui: Awaited<ReturnType<typeof startUi>>;
let browser: Browser;
let page: Page;
const problems: string[] = [];

beforeAll(async () => {
  await build({ configFile: path.join(root, 'packages/dashboard/vite.config.ts'), logLevel: 'error' }); // never test an old build
  work = mkdtempSync(path.join(tmpdir(), 'rehearsal-ui-'));
  const configs = ['case-04', 'case-15'].map((id) => path.join(root, 'demo/build', id, 'rehearsal.yaml'));
  ui = await startUi({ port: 0, workDir: work, configs, root });
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('pageerror', (e) => problems.push(e.message));
});
afterAll(async () => {
  await browser?.close();
  await ui?.close();
  rmSync(work, { recursive: true, force: true });
});

describe('dashboard', () => {
  it('runs a rehearsal by keyboard, shows live progress, then the result', async () => {
    await page.goto(ui.url);
    await page.getByText('has not been rehearsed yet').waitFor();
    await page.keyboard.press('Tab'); // skip link
    await page.keyboard.press('Tab'); // project
    await page.keyboard.press('Tab'); // mode
    await page.keyboard.press('Tab'); // run button
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('Run rehearsal');
    await page.keyboard.press('Enter');
    await page.locator('.progress .cell.running').first().waitFor();
    const crashed = page.waitForEvent('pageerror', { timeout: 0 }).then((e) => { throw e; }); // fail at once, not after the time limit
    crashed.catch(() => {});
    await Promise.race([page.locator('.verdict.unsafe').waitFor({ timeout: 400_000 }), crashed]);
    expect(await page.locator('.grid .cell.broken').first().textContent()).toContain('Breaks'); // words, not only colour
    expect(await page.locator('.timeline .step').count()).toBeGreaterThan(4);
    expect(await page.getByText('Old browser tabs stay open').count()).toBe(1);
  });

  it('shows the evidence of a failure and replays it', async () => {
    await page.locator('.grid button.cell.broken').first().press('Enter');
    await page.getByRole('heading', { name: /Silent data loss/ }).waitFor();
    const image = page.locator('img.shot');
    await expect.poll(() => image.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(500);
    for (const name of ['Request', 'Server log', 'Steps']) expect(await page.getByRole('heading', { name }).count()).toBeGreaterThan(0);
    await page.getByRole('button', { name: 'Replay' }).click();
    await page.getByText('The same step failed again.').waitFor({ timeout: 200_000 });
  });

  it('compares before and after for the suggested fix', async () => {
    await page.getByRole('link', { name: /Back to the overview/ }).click();
    await page.getByRole('link', { name: 'Compare before and after' }).click();
    await page.getByRole('heading', { name: 'After the fix' }).waitFor();
    expect(await page.locator('.mini.unsafe').count()).toBe(1);
    expect(await page.locator('.mini.safe').textContent()).toContain('0 failures during the release');
    expect(await page.locator('.badge.pass').textContent()).toContain('Verified');
    expect(problems).toEqual([]);
  });

  it('refuses requests from other websites and unknown projects', async () => {
    const post = (headers: Record<string, string>, body: unknown) => fetch(`${ui.url}/api/runs`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    expect((await post({}, { slug: 'case-15', mode: 'smart' })).status).toBe(403);
    expect((await post({ 'x-rehearsal': '1' }, { slug: '../etc', mode: 'smart' })).status).toBe(400);
    expect((await fetch(`${ui.url}/api/evidence/..%2f..%2fx/y/screenshot.png`)).status).toBe(400);
  });
});
