import { cpSync } from 'node:fs'
import { defineConfig, type UserConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// `vite build` makes the desktop app, `vite build --mode hub` the page for relatives. Two builds,
// so that neither ships the other's files. `--mode mockup` makes the mock-up of the shared hub, a
// folder that is never shipped.
const hubPage: UserConfig = {
  // The pages without a script (hub/static/hub.css) have the mark too, under a name that stays.
  plugins: [react(), tailwindcss(), { name: 'mark', closeBundle: () => cpSync('public/logo-mask.svg', '../hub/dist/logo-mask.svg') }],
  base: '/app/',
  publicDir: 'hub-public',
  build: { outDir: '../hub/dist', emptyOutDir: true, assetsInlineLimit: 0, rolldownOptions: { input: ['hub.html', 'event.html'] } },
}

// Its addresses are relative, so the folder works under any address. The invented family (30 MB) is
// not in git; scripts/sample_archive.py makes it.
const mockup: UserConfig = {
  plugins: [react(), tailwindcss(), { name: 'family', closeBundle: () => cpSync('mockup/data', 'mockup-dist/mockup/data', { recursive: true }) }],
  base: './',
  publicDir: false,
  build: { outDir: 'mockup-dist', emptyOutDir: true, rolldownOptions: { input: 'mockup.html' } },
}

export default defineConfig(({ mode }) => mode === 'hub' ? hubPage : mode === 'mockup' ? mockup : {
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.MNEMOSYNE_BACKEND || 'http://localhost:8000',
        changeOrigin: true,
        timeout: 0,
        proxyTimeout: 0,
      },
    },
  },
})
