import { createPythonBotExecutor } from './python-executor.js'

const executor = createPythonBotExecutor()
executor.then(
  (ready) => {
    self.postMessage({ type: 'python-worker-ready' })
    self.onmessage = async (event: MessageEvent<unknown>) => self.postMessage(await ready.execute(event.data))
  },
  () => self.postMessage({ type: 'python-worker-init-failed' }),
)
