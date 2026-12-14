// Inlines the single script and stylesheet into index.html so the package also runs when a platform opens it from file://.
// Usage: node scripts/make-standalone.mjs   (after: VITE_GAME_MODE=authored VITE_STANDALONE=1 vite build)
import { readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../dist-standalone/', import.meta.url));
let html = await readFile(`${dir}index.html`, 'utf8');
const script = html.match(/<script type="module" crossorigin src="\.\/(assets\/[^"]+\.js)"><\/script>/);
const style = html.match(/<link rel="stylesheet" crossorigin href="\.\/(assets\/[^"]+\.css)">/);
if (!script || !style) throw new Error('standalone build did not produce exactly one script and one stylesheet');
const js = (await readFile(`${dir}${script[1]}`, 'utf8')).replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const css = await readFile(`${dir}${style[1]}`, 'utf8');
// Function replacements: the bundled code contains "$" sequences that a string replacement would expand.
html = html.replace(script[0], () => `<script type="module">${js}</script>`).replace(style[0], () => `<style>${css}</style>`);
await writeFile(`${dir}index.html`, html);
await rm(`${dir}${script[1]}`);
await rm(`${dir}${style[1]}`);
console.log(`Standalone: dist-standalone/index.html ${Buffer.byteLength(html)} bytes (script and style inlined)`);
