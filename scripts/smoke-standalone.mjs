// Opens the standalone build straight from disk (file://) and plays one episode to its ending.
// Usage: node scripts/smoke-standalone.mjs
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const page_url = fileURLToPath(new URL('../dist-standalone/index.html', import.meta.url));
const problems = [];
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL ?? 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 780 } });
  page.on('console', message => { if (message.type() === 'error') problems.push(`console: ${message.text()}`); });
  page.on('pageerror', error => problems.push(`pageerror: ${error.message}`));
  page.on('requestfailed', request => problems.push(`requestfailed: ${request.url()}`));
  await page.goto(`file://${page_url}`, { waitUntil: 'domcontentloaded' });
  await page.locator('.poster-card').first().waitFor({ state: 'visible' });
  const posters = await page.locator('.poster-card').count();
  await page.locator('.poster-card', { hasText: '裁员名单' }).first().click();
  await page.waitForURL(/#\/play\//);
  for (const action of ['read_roster', 'ask_permission', 'demo_transfer']) {
    await page.locator(`button[data-action="${action}"]`).click();
    await page.waitForFunction(id => !document.querySelector(`button[data-action="${id}"]`), action);
  }
  await page.locator('.ending-panel').waitFor({ state: 'visible', timeout: 20000 });
  const ending = await page.locator('.scene-title h1').innerText();
  const result = { url: `file://${page_url}`, posters, ending, problems };
  console.log(JSON.stringify(result, null, 2));
  if (posters !== 5 || ending !== '系统申请调休' || problems.length) process.exitCode = 1;
} finally { await browser.close(); }
