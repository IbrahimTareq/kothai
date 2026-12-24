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
      // The connector: Settings shows this page's own address for it, which in
      // dev is 5174, so without this the command it gave reached nothing.
      '/mcp': 'http://localhost:5173',
      // Every other page load goes to the Node server when nobody is signed in,
      // for its sign-in page. The app has none: on a 401 it reloads to reach the
      // server's, and Vite answering with the app again reloaded it forever.
      '^': {
        target: 'http://localhost:5173',
        // The address to serve from Vite, or nothing to pass the request on.
        bypass: async (req, res, { target }) => {
          if (!req.headers.accept?.includes('text/html')) return req.url
          const status = await fetch(`${target}/api/v1/status`, {
            headers: { cookie: req.headers.cookie ?? '' },
          }).catch(() => null) // Vite is up before the Node server is
          if (status?.status === 401) return
          // Asking may renew the session, which the server does at most hourly.
          const renewed = status?.headers.get('set-cookie')
          if (renewed) res?.setHeader('Set-Cookie', renewed)
          return req.url
        },
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
})
