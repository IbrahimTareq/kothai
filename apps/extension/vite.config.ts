import { defineConfig } from 'vite'

export default defineConfig({
  root: import.meta.dirname,
  // An extension's pages are opened from its own folder, not from a site's root.
  base: './',
  build: {
    target: 'chrome120',
    outDir: 'dist',
    emptyOutDir: true,
    modulePreload: false,
    rollupOptions: {
      input: ['popup.html', 'connect.html', 'worker.ts'].map(f => `${import.meta.dirname}/${f}`),
      // The manifest names worker.js, so nothing here takes a hash.
      output: { entryFileNames: '[name].js', chunkFileNames: '[name].js', assetFileNames: '[name][extname]' },
    },
  },
})
