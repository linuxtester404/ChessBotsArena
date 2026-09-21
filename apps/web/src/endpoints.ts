function configuredOrigin(): URL | null {
  const value = import.meta.env.VITE_API_ORIGIN
  if (!value) return null
  const url = new URL(value)
  if (url.origin !== value || !['http:', 'https:'].includes(url.protocol)) throw new Error('VITE_API_ORIGIN must be an exact HTTP(S) origin')
  return url
}

const api = configuredOrigin()
export const apiUrl = (path: string) => api ? new URL(path, api).toString() : path
export const webSocketUrl = (path: string) => { const url = new URL(path, api ?? window.location.origin); url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'; return url.toString() }
