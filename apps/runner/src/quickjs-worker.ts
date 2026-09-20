import { executeJsBotInQuickJs } from './quickjs-executor.js'

self.onmessage = async (event: MessageEvent<unknown>) => {
  const result = await executeJsBotInQuickJs(event.data)
  self.postMessage(result)
}
