import { defineConfig } from 'vite'
import { copyFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const configDirectory = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const pyodideDirectory = dirname(require.resolve('pyodide/package.json'))
const pyodideAssets = ['pyodide.asm.js', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json']

export default defineConfig({
  test: { testTimeout: 30_000, hookTimeout: 30_000 },
  worker: { format: 'es' },
  plugins: [{
    name: 'copy-local-pyodide-runtime',
    generateBundle() {
      mkdirSync(join(configDirectory, 'dist', 'assets'), { recursive: true })
      for (const asset of pyodideAssets) copyFileSync(join(pyodideDirectory, asset), join(configDirectory, 'dist', 'assets', asset))
    },
  }],
})
