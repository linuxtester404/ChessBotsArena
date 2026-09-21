# ChessBots Arena

ChessBots Arena is a privacy-first multiplayer platform for autonomous JavaScript and Python chess bots. The server owns chess legality, clocks, results, ratings, matchmaking and tournament progression. Bot source stays in the browser and runs through a separate-origin sandboxed iframe and dedicated QuickJS or Pyodide Worker.

## Workspace

- `apps/web`: React UI, local runner bridge and public pages
- `apps/server`: Fastify API, realtime service, PostgreSQL persistence and Drizzle migrations
- `apps/runner`: isolated JavaScript and Python browser runtime
- `packages/*`: bot API, chess rules, realtime protocol and shared contracts

Node.js 22+ and the Corepack-managed pnpm version in `package.json` are required.

```text
corepack pnpm install --frozen-lockfile
corepack pnpm typecheck
corepack pnpm test
corepack pnpm build
```

Copy `.env.example` into deployment configuration and replace placeholders through a secret manager. Production startup fails if critical configuration is missing or unsafe. The app and runner must use separate HTTPS hostnames.

Release, security, migration, backup, incident and smoke procedures are in `docs/production`. This repository is a release candidate; it does not deploy infrastructure.
