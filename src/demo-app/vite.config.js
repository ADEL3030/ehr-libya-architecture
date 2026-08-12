import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  base: './',
  plugins: [react()],
  // Build straight into the folder GitHub Pages serves (repo-root /demo) so a
  // build can never diverge from what the landing page links to.
  build: { outDir: '../../demo', emptyOutDir: true },
});
