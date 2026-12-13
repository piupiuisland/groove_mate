// SPDX-License-Identifier: GPL-2.0-only
import { expect, test } from './fixtures.ts';

test('the app shell loads without errors under the Pages path', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') problems.push(`console: ${msg.text()}`);
  });
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`);
  });

  await page.goto('./');

  await expect(page).toHaveTitle('Groove Mate');
  await expect(page.getByRole('heading', { name: 'My Songs' })).toBeVisible();
  await expect(page.getByRole('button', { name: '+ Import Song' })).toBeVisible();
  expect(problems).toEqual([]);
});

test('the web app manifest is valid and its icons load', async ({ page, request }) => {
  await page.goto('./');
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  const manifestUrl = new URL(href ?? '', page.url()).href;

  const response = await request.get(manifestUrl);
  expect(response.ok()).toBe(true);
  const manifest = (await response.json()) as {
    name: string;
    display: string;
    start_url: string;
    icons: { src: string; sizes: string; purpose?: string }[];
  };

  expect(manifest.name).toBe('Groove Mate');
  expect(manifest.display).toBe('standalone');
  expect(manifest.start_url.startsWith('./')).toBe(true);
  const sizes = manifest.icons.map((icon) => icon.sizes);
  expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']));
  expect(manifest.icons.some((icon) => icon.purpose === 'maskable')).toBe(true);

  for (const icon of manifest.icons) {
    const iconResponse = await request.get(new URL(icon.src, manifestUrl).href);
    expect(iconResponse.ok(), icon.src).toBe(true);
    expect(iconResponse.headers()['content-type']).toMatch(/^image\//);
  }
});

test('e2e runs are hermetic: requests to other origins are aborted', async ({ page }) => {
  await page.goto('./');
  const outcome = await page.evaluate(async () => {
    try {
      await fetch('https://example.com/', { mode: 'no-cors' });
      return 'reached';
    } catch {
      return 'blocked';
    }
  });
  expect(outcome).toBe('blocked');
});
