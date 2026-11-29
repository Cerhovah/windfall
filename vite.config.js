import { defineConfig } from 'vite';

// base './' so the build works from any sub-path (itch.io, GitHub Pages, a zip opened via a local server)
export default defineConfig({
  base: './',
  build: { chunkSizeWarningLimit: 2000, target: 'es2020' },
});
