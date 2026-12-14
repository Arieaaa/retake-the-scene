import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// VITE_STANDALONE=1 bundles every chunk into one file so the package can be inlined and opened from file://.
const standalone = process.env.VITE_STANDALONE === '1';

export default defineConfig({
  plugins: [react(), {
    name: 'exclude-private-site-modules',
    generateBundle(_options, bundle) {
      if (process.env.VITE_GAME_MODE !== 'site') return;
      for (const output of Object.values(bundle)) {
        if (output.type === 'chunk' && Object.keys(output.modules).some(id => /\/(server|fixtures|content)\//.test(id))) {
          this.error('Site JavaScript contains private rules, fixtures or episode packages.');
        }
      }
    },
  }],
  // Relative asset URLs keep the H5 package playable when a platform hosts it under a sub-path.
  base: './',
  server: { host: '127.0.0.1', port: 5173 },
  build: standalone
    ? { outDir: 'dist-standalone', cssCodeSplit: false, modulePreload: false, rollupOptions: { output: { inlineDynamicImports: true } } }
    : { outDir: 'dist' },
});
