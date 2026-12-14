// Verifies the packaged H5 build the way a platform would host it: extracted, served under a sub-path.
// Usage: node scripts/smoke-package.mjs submission/retake-the-scene-h5.zip
import { chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { extname, join, normalize, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const zip = resolve(process.argv[2] ?? 'submission/retake-the-scene-h5.zip');
const dir = await mkdtemp(join(tmpdir(), 'retake-smoke-'));
execFileSync('unzip', ['-q', zip, '-d', dir]);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.wav': 'audio/wav' };
const server = createServer(async (incoming, outgoing) => {
  const path = decodeURIComponent(new URL(incoming.url, 'http://x').pathname);
  if (!path.startsWith('/app/')) { outgoing.writeHead(404).end(); return; }
  const file = normalize(join(dir, path.slice('/app/'.length) || 'index.html'));
  if (!file.startsWith(dir)) { outgoing.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    outgoing.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch { outgoing.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}/app/`;
const problems = [];
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL ?? 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 780 } });
  page.on('console', message => { if (message.type() === 'error') problems.push(`console: ${message.text()}`); });
  page.on('pageerror', error => problems.push(`pageerror: ${error.message}`));
  page.on('requestfailed', request => problems.push(`requestfailed: ${request.url()}`));
  const started = Date.now();
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.locator('.poster-card').first().waitFor({ state: 'visible' });
  const firstPaintMs = Date.now() - started;
  const posters = await page.locator('.poster-card').count();
  const brokenImages = await page.evaluate(() => [...document.images].filter(image => !image.complete || image.naturalWidth === 0).length);
  await page.locator('.poster-card', { hasText: '裁员名单' }).first().click();
  await page.waitForURL(/#\/play\//);
  for (const action of ['read_roster', 'ask_permission', 'demo_transfer']) {
    await page.locator(`button[data-action="${action}"]`).click();
    await page.waitForFunction(id => !document.querySelector(`button[data-action="${id}"]`), action);
  }
  // The rehearsal transport holds each turn briefly before committing; wait for the real ending, not the pending state.
  await page.locator('.ending-panel').waitFor({ state: 'visible', timeout: 20000 });
  const ending = await page.locator('.scene-title h1').innerText();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('.scene-title h1').waitFor({ state: 'visible' });
  const afterReload = await page.locator('.scene-title h1').innerText();
  const result = { origin, firstPaintMs, posters, brokenImages, ending, afterReload, problems };
  console.log(JSON.stringify(result, null, 2));
  if (posters !== 5 || brokenImages || ending !== '系统申请调休' || afterReload !== ending || problems.length) process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
  await rm(dir, { recursive: true, force: true });
}
