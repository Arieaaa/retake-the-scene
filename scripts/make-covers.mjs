// Renders the two submission covers (1:1 and 9:16) from the original poster art.
// Usage: node scripts/make-covers.mjs [outputDir]   (default: submission)
import { chromium } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const outDir = process.argv[2] ?? 'submission';
const episodes = ['wedding', 'office', 'romance', 'hiss', 'reply'];
const posters = Object.fromEntries(await Promise.all(episodes.map(async id => [id, await readFile(`${root}public/art/${id}.svg`, 'utf8')])));
const svg = id => posters[id].replace('<svg ', '<svg preserveAspectRatio="xMidYMid slice" ');

const base = `
  :root { --bg: #191d18; --accent: #d9e88b; --muted: #b8bdae; --ink: #f2f4e6; --border: #43493b; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: var(--bg); color: var(--ink); font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif; }
  .frame { display: flex; flex-direction: column; justify-content: space-between; padding: 64px; background:
    radial-gradient(1200px 700px at 85% -10%, rgba(217, 232, 139, .12), transparent 60%), var(--bg); }
  .label { display: inline-flex; align-items: center; gap: 14px; font-size: 26px; letter-spacing: 6px; color: var(--accent); }
  .label i { width: 14px; height: 14px; border-radius: 50%; background: var(--accent); }
  h1 { font-size: 168px; line-height: 1.02; font-weight: 800; letter-spacing: 4px; }
  .en { margin-top: 22px; font-size: 30px; letter-spacing: 14px; color: var(--muted); }
  .tag { margin-top: 34px; font-size: 46px; color: var(--accent); font-weight: 600; }
  .foot { font-size: 26px; color: var(--muted); letter-spacing: 2px; }
  .poster { overflow: hidden; border-radius: 22px; border: 2px solid var(--border); }
  .poster svg { display: block; width: 100%; height: 100%; }
`;

const square = `<!doctype html><meta charset="utf-8"><style>${base}
  .frame { width: 1080px; height: 1080px; }
  .row { display: grid; grid-template-columns: repeat(5, 1fr); gap: 18px; }
  .row .poster { height: 156px; }
</style><div class="frame">
  <div><span class="label"><i></i>AI 互动短剧 · 五部原创</span>
    <h1 style="margin-top:34px">这集我来演</h1><div class="en">RETAKE THE SCENE</div>
    <div class="tag">穿进配角，接管现场，改写结局</div></div>
  <div class="row">${episodes.map(id => `<div class="poster">${svg(id)}</div>`).join('')}</div>
  <div class="foot">选一部戏 · 接三拍戏 · 看结局 · 倒带重演　｜　手机竖屏 · 无需登录</div>
</div>`;

const vertical = `<!doctype html><meta charset="utf-8"><style>${base}
  .frame { width: 1080px; height: 1920px; padding: 84px 72px; }
  h1 { font-size: 158px; margin-top: 44px; white-space: nowrap; }
  .en { font-size: 34px; letter-spacing: 16px; margin-top: 26px; }
  .tag { font-size: 50px; margin-top: 36px; }
  .hero { height: 600px; margin-top: 60px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-top: 24px; }
  .grid .poster { height: 262px; }
  .foot { font-size: 28px; margin-top: 36px; }
</style><div class="frame">
  <div><span class="label"><i></i>AI 互动短剧 · 五部原创</span>
    <h1>这集我来演</h1><div class="en">RETAKE THE SCENE</div>
    <div class="tag">穿进配角，接管现场，改写结局</div></div>
  <div><div class="poster hero">${svg('hiss')}</div>
    <div class="grid">${['wedding', 'office', 'romance', 'reply'].map(id => `<div class="poster">${svg(id)}</div>`).join('')}</div></div>
  <div class="foot">选一部戏 · 接三拍戏 · 看结局 · 倒带重演　｜　手机竖屏 · 无需登录</div>
</div>`;

await mkdir(`${root}${outDir}`, { recursive: true });
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL ?? 'chrome' });
try {
  for (const [name, html, width, height] of [['cover-1x1.png', square, 1080, 1080], ['cover-9x16.png', vertical, 1080, 1920]]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    await page.setContent(html, { waitUntil: 'load' });
    const png = await page.screenshot({ type: 'png' });
    await writeFile(`${root}${outDir}/${name}`, png);
    console.log(`${outDir}/${name} ${width}x${height} ${png.byteLength} bytes`);
    await page.close();
  }
} finally { await browser.close(); }
