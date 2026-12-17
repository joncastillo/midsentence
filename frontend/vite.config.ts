import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The backend address comes from scripts/dev.py (config/default.yaml -> server).
const backend = process.env.MIDSENTENCE_BACKEND ?? 'http://127.0.0.1:8765'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  worker: { format: 'es' }, // the in-browser voice (kokoroWorker.ts) loads its WebAssembly through import.meta
  server: {
    host: '127.0.0.1',
    proxy: {
      '/api': { target: backend, changeOrigin: false },
      '/ws': { target: backend.replace(/^http/, 'ws'), ws: true },
    },
  },
})
