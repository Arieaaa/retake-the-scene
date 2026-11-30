import { copyFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { build } from 'vite';

await build({
  configFile: false,
  publicDir: false,
  build: {
    outDir: 'dist-function',
    emptyOutDir: true,
    target: 'es2022',
    minify: false,
    lib: { entry: 'server/function.ts', formats: ['es'], fileName: () => 'game.mjs' },
    rollupOptions: { onwarn(warning, warn) { if (warning.code === 'UNRESOLVED_IMPORT') throw new Error(warning.message); warn(warning); } },
  },
});
copyFileSync('functions/index.ts', 'dist-function/index.ts');
// The public site origin is build-time configuration, not a credential; env still overrides it.
const origin = process.env.RETAKE_SITE_ORIGIN ?? '';
if (origin && new URL(origin).origin !== origin) throw new Error('RETAKE_SITE_ORIGIN must be a canonical origin.');
writeFileSync('dist-function/origin.mjs', `export const SITE_ORIGIN = ${JSON.stringify(origin)};\n`);
const files = readdirSync('dist-function').sort();
if (files.join(',') !== 'game.mjs,index.ts,origin.mjs') throw new Error('Unexpected Function bundle contents.');
const output = readFileSync('dist-function/game.mjs', 'utf8');
if (/node:sqlite|localStorage|retake\.authored\.v1|fixtures\/public/.test(output)) throw new Error('Function contains local-only code.');
console.log('Function package: dist-function/ (SDK injected by Sites; schema applied separately).');
