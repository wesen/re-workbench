import { defineConfig, type Plugin } from 'vite'
import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url))

/** golden/bundle (the files runs read: demos, toy driver, fixtures) as one file, bundle.pack: the files of
 *  files.json, in its order, one after the other. One request, and no server decides that a .gz is an encoding. */
function bundlePack(): Plugin {
  const pack = () => {
    const files: { path: string }[] = JSON.parse(readFileSync(r('../golden/bundle/files.json'), 'utf8'))
    return Buffer.concat(files.map(f => readFileSync(r(`../golden/bundle/state/${f.path}`))))
  }
  return {
    name: 'rewb-bundle-pack',
    configureServer(server) {
      server.middlewares.use('/bundle.pack', (_req, res) => {
        const data = pack()
        res.setHeader('Content-Type', 'application/octet-stream')
        res.setHeader('Content-Length', String(data.length))
        res.end(data)
      })
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'bundle.pack', source: pack() })
    },
  }
}

// The page and the worker load the original JavaScript (store.js, shapes.js, widgets.js, app.css) straight from
// the imported snapshot: one source of truth, read-only. Golden recordings come from ../golden.
export default defineConfig({
  plugins: [react(), bundlePack()],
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
  optimizeDeps: { exclude: ['quickjs-emscripten-core', '@jitl/quickjs-wasmfile-release-sync'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
})
