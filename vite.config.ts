import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The Node server (apps/server/index.ts) owns /api and serves the built
// client from ./dist in production. In dev, Vite serves the client on 5174
// with HMR and proxies API requests through to the Node server on 5173.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    proxy: {
      '/api': 'http://localhost:5173',
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
})
