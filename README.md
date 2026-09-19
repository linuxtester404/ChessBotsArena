# ChessBots Arena — Production

Multiplayer bot-management chess game. Humans own and manage bots; bots make the moves.

This is the production repository foundation (pnpm monorepo). It currently contains
only the approved workspace skeleton and minimal bootstrap applications — no gameplay,
authentication, database schema, matchmaking, ratings, match engine, or runner
integration is implemented yet.

## Approved V1 stack

- **Frontend:** React, TypeScript, Vite, Tailwind CSS, React Router, Zustand, react-chessboard
- **Backend:** Node.js, TypeScript, Fastify, WebSocket transport (transport package chosen in the realtime phase), JSON protocol
- **Database:** PostgreSQL + Drizzle ORM (schema/driver/provider decisions deferred to the database phase)
- **Runner direction:** QuickJS/WASM, Pyodide, separate runner origin, sandboxed iframe, dedicated Workers (integration comes later)

## Workspace layout

```
apps/
  web/                React + Vite application (minimal placeholder)
  server/             Node.js + Fastify API (GET /health only)
  runner/             Browser-runner shell (integration later)
packages/
  protocol/           Shared protocol definitions (placeholder)
  chess-core/         Chess rules core (placeholder)
  shared/             Shared utilities (placeholder)
  bot-api/            Bot API contract (placeholder)
```

## Requirements

- Node.js >= 22
- pnpm pinned via the `packageManager` field in `package.json` (use Corepack: `corepack enable`)

## Scripts (root)

| Script | Purpose |
| --- | --- |
| `pnpm build` | Build all workspaces |
| `pnpm typecheck` | Typecheck all workspaces |
| `pnpm test` | Run workspace tests (where present) |
| `pnpm lint` | Lint workspaces (where configured) |
| `pnpm dev` | Start web + server dev servers (not used for validation) |

## Status

Foundation only. Feature implementation starts in a later phase; do not add
features, schema, protocol, or sandbox configuration ahead of the approved plan.
