import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'

// Multi-page build: the game (index.html) and the gated analytics
// dashboard (dashboard.html) are separate entry points, so the dashboard
// ships its own bundle and never bloats the game.
// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Build stamp sent with play detail, to compare behaviour before/after a change.
  define: { __BUILD_ID__: JSON.stringify(new Date().toISOString().slice(0, 16)) },
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        dashboard: resolve(__dirname, 'dashboard.html'),
      },
    },
  },
})
