// Runs spikes S2–S4 in Playwright's Chromium, Firefox and WebKit (headless).
// Usage: node spikes/run-browsers.mjs [s2 s3 s4]    Manual: node spikes/run-browsers.mjs --serve
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium, firefox, webkit } from '@playwright/test';

const dir = path.join(path.dirname(new URL(import.meta.url).pathname), 'web');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg' };
const server = createServer(async (req, res) => {
  const file = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!file.startsWith(dir)) return res.writeHead(403).end();
  try {
    const body = await readFile(file.endsWith('/') ? file + 'index.html' : file);
    res.writeHead(200, { 'content-type': types[path.extname(file) || '.html'] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(5199, '127.0.0.1', r));
if (process.argv.includes('--serve')) {
  console.log('Open http://127.0.0.1:5199/ in each browser. Ctrl-C to stop.');
} else {
  const which = process.argv.slice(2).filter((a) => /^s\d$/.test(a));
  const spikes = which.length ? which : ['s2', 's3', 's4'];
  const engines = {
    chromium: [chromium, { args: ['--autoplay-policy=no-user-gesture-required'] }],
    firefox: [firefox, { firefoxUserPrefs: { 'media.autoplay.default': 0 } }],
    webkit: [webkit, {}],
  };
  const results = {};
  for (const [name, [type, opts]] of Object.entries(engines)) {
    const browser = await type.launch(opts);
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.error(name, 'pageerror', e.message));
    await page.goto('http://127.0.0.1:5199/');
    await page.waitForSelector('body[data-ready]');
    results[name] = { version: browser.version() };
    for (const s of spikes) {
      try {
        results[name][s] = await page.evaluate((s) => window[s](), s);
      } catch (e) {
        results[name][s] = { error: String(e.message).split('\n')[0] };
      }
    }
    await browser.close();
  }
  console.log(JSON.stringify(results, null, 1));
  server.close();
}
