import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const exactHttpsOrigin = (value: string, name: string) => { let url: URL; try { url = new URL(value) } catch { throw new Error(`${name} must be an exact HTTPS origin`) }; if (url.protocol !== 'https:' || url.origin !== value || url.username || url.password) throw new Error(`${name} must be an exact HTTPS origin`); return url.origin }

export default defineConfig(({ mode }) => {
  if (mode !== 'production') return { plugins: [react(), tailwindcss()], test: { environment: 'jsdom' } }
  const env = loadEnv(mode, process.cwd(), '')
  const app = exactHttpsOrigin(env.VITE_APP_ORIGIN, 'VITE_APP_ORIGIN')
  const api = exactHttpsOrigin(env.VITE_API_ORIGIN, 'VITE_API_ORIGIN')
  const runner = exactHttpsOrigin(env.VITE_RUNNER_ORIGIN, 'VITE_RUNNER_ORIGIN')
  if (new URL(app).hostname === new URL(runner).hostname) throw new Error('Runner must use a separate hostname')
  const headers = `/*\n  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src ${api} ${api.replace('https:', 'wss:')}; frame-src ${runner}; worker-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'\n  Strict-Transport-Security: max-age=31536000\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()\n  X-Frame-Options: DENY\n`
  return { plugins: [react(), tailwindcss(), { name: 'staging-edge-policy', generateBundle() { this.emitFile({ type: 'asset', fileName: '_headers', source: headers }); this.emitFile({ type: 'asset', fileName: '_redirects', source: '/* /index.html 200\n' }) } }], test: { environment: 'jsdom' } }
})
