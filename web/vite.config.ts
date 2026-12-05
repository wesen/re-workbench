import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url))

// The page and the worker load the original JavaScript (store.js, shapes.js, widgets.js, app.css) straight from
// the imported snapshot: one source of truth, read-only. Golden recordings come from ../golden.
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@ninq': r('../imports/epson-driver-2026-12-05/tools/ninqlib'),
      '@binq': r('../imports/epson-driver-2026-12-05/tools/binqlib'),
      '@golden': r('../golden'),
    },
  },
  server: { fs: { allow: [r('..')] } },
  worker: { format: 'es' },
  // quickjs-emscripten loads its .wasm by URL: pre-bundling would break the URL
  optimizeDeps: { exclude: ['quickjs-emscripten', '@jitl/quickjs-wasmfile-release-sync'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
})
