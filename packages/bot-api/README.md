# ChessBots Arena V1 Bot API

`@chessbots-arena/bot-api` defines the language-neutral contract a bot will
use when local runner support becomes available. This package defines data and
validates its shape; it does **not** execute bot source.

## Contract

A bot conceptually receives `BotInput` and returns a proposed `BotMove`.

```ts
type BotInput = {
  fen: string
  color: 'white' | 'black'
  legalMoves: Array<{ from: string; to: string; promotion: 'q' | 'r' | 'b' | 'n' | null }>
  moveNumber: number
  timeRemainingMs: number
  opponentTimeRemainingMs: number
  seed: string
}

type BotMove = {
  from: string
  to: string
  promotion?: 'q' | 'r' | 'b' | 'n' | null
}
```

Both validators use a strict-object policy: every listed field is required for
`BotInput`, except `BotMove.promotion`, and unknown fields are rejected.
An omitted output promotion is normalized to `null` when it is compared with
`legalMoves`.

`moveNumber` is the standard FEN fullmove number: it starts at 1 and
increments after Black moves. `color` identifies the player choosing a move.

`seed` is a platform-provided deterministic-randomness input for a future
runner. This package does not implement a seeded random-number generator.

This phase checks `fen` only as a nonempty string. Chess position parsing and
validation remain the responsibility of chess-core and the server.

The platform provides `legalMoves`; a returned move is only a proposal. The
platform independently checks membership and chess legality, controls clocks,
adjudicates results, and owns ratings and match state.

## JavaScript author shape

Use one local `.js` file. When the JavaScript runner is available, the
conceptual entry point is:

```js
export function chooseMove(input) {
  return { from: 'e2', to: 'e4' }
}
```

## Python author shape

Use one local `.py` file. When the Python runner is available, the
conceptual entry point is:

```python
def choose_move(input):
    return { 'from': 'e2', 'to': 'e4' }
```

## Platform boundary

Runtime support is upcoming. This contract does not upload or permanently
store bot source, so the source remains local under the current architecture.
Competitive runner rules will prohibit network access. The platform validates
each returned move. Bot source is not trusted to modify clocks, FEN, results,
opponent state, server state, or ratings.
