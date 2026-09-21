import { defineConfig, loadEnv } from 'vite'
import { copyFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const configDirectory = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const pyodideDirectory = dirname(require.resolve('pyodide/package.json'))
const pyodideAssets = ['pyodide.asm.js', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json']

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  let appOrigin = env.VITE_APP_ORIGIN
  if (mode === 'production') { let url: URL; try { url = new URL(appOrigin) } catch { throw new Error('VITE_APP_ORIGIN must be an exact HTTPS origin') }; if (url.protocol !== 'https:' || url.origin !== appOrigin || url.username || url.password) throw new Error('VITE_APP_ORIGIN must be an exact HTTPS origin') }
  return {
  test: { testTimeout: 30_000, hookTimeout: 30_000 },
  worker: { format: 'es' },
  plugins: [{
    name: 'copy-local-pyodide-runtime',
    generateBundle() {
      mkdirSync(join(configDirectory, 'dist', 'assets'), { recursive: true })
      for (const asset of pyodideAssets) copyFileSync(join(pyodideDirectory, asset), join(configDirectory, 'dist', 'assets', asset))
      if (mode === 'production') this.emitFile({ type: 'asset', fileName: '_headers', source: `/*\n  Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'none'; connect-src 'self'; worker-src 'self'; img-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors ${appOrigin}\n  Strict-Transport-Security: max-age=31536000\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()\n\n` })
    },
  }],
  }
})
