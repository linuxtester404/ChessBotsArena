# ChessBots Arena local JavaScript runner

This package is the local JavaScript execution boundary. It uses
`quickjs-emscripten` to run a single bot source file in a fresh QuickJS/WASM
context for every request. User source never runs in the browser application
realm.

## Request and result

The Worker accepts only a strict `run-js-bot` request with an opaque `runId`,
source string, and canonical `BotInput` from `@chessbots-arena/bot-api`. Every
result includes the same `runId`. The host ignores mismatched responses.

Successful results contain a validated `BotMove`. Failures use bounded,
source-free messages and one of: `invalid-request`, `syntax-error`,
`missing-entrypoint`, `runtime-error`, `timeout`, `invalid-output`,
`move-not-in-legal-moves`, or `runner-error`.

The only V1 entrypoint is synchronous:

```js
export function chooseMove(input) {
  return { from: 'e2', to: 'e4' }
}
```

Promises and async functions are rejected as invalid output. Imports are not
supported.

## Isolation and timeout

`LocalJsBotRunner` creates one Worker for one request and terminates it after
the matching response, error, or timeout. The configurable
`LOCAL_VALIDATION_TIMEOUT_MS` default is 1000 ms. It is a technical local
validation default, not a competitive move-time rule.

Each Worker creates and disposes one QuickJS runtime and context. The executor
also installs a QuickJS interrupt handler as defense in depth. Worker
termination is the hard timeout that can stop a blocked guest loop.

## Guest boundary

Input crosses into QuickJS through JSON serialization. Output is serialized in
the guest, copied into the host as plain JSON, then validated for shape and
membership in `legalMoves`. This is local candidate validation; the future
server and chess-core remain final authorities.

The guest receives no browser or Node bridge. It has no injected `fetch`,
`WebSocket`, `XMLHttpRequest`, `window`, `document`, storage, filesystem,
process, or network capability. `Math.random` throws; a seeded RNG is not
implemented in this phase. Source exists only transiently in caller memory,
the Worker message, and the disposable QuickJS context. The runner does not
persist or log source.

My Bot is not connected to this package yet. Python, Pyodide, matchmaking,
server execution, source upload, and ratings are outside this phase.
