import { LocalJsBotRunner } from './host-controller.js'
// Keep the Python Worker and its local Pyodide assets in the runner build.
// Python is intentionally not exposed through this D5 browser message surface yet.
import './python-host-controller.js'
import { failure, validateJsBotRunRequest } from './types.js'
const appOrigin = import.meta.env.VITE_APP_ORIGIN
const runner = new LocalJsBotRunner()
window.addEventListener('message', async (event) => {
  if (!appOrigin || event.origin !== appOrigin || event.source !== window.parent) return
  const request = validateJsBotRunRequest(event.data)
  let result
  try {
    result = request.ok
      ? await runner.run(request.value)
      : failure(request.runId, 'invalid-request', request.message)
  } catch {
    result = failure(
      request.ok ? request.value.runId : request.runId,
      'runner-error',
      'Runtime validation could not be completed.',
    )
  }
  window.parent.postMessage(result, appOrigin)
})
if (appOrigin && window.parent !== window) window.parent.postMessage({ type: 'runner-ready' }, appOrigin)
