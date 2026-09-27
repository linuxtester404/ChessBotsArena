# ChessBots Arena — AI Project State

## Current checkpoint

- Branch: `staging-release`
- Starting committed base: `e7ea35c15de339e7a50b9eccbeeb014aef32dfef` (`release-candidate-final`)
- Status: final community-expansion mandate in progress; all current work is intentional and uncommitted.
- Constraints observed: no push, remote change, production deployment, or production database connection.

## Post-release expansion — Stage 1: local V1 versus V2 Test Room

- The Test Room can compare two JavaScript and/or Python files for 1, 5, 10, 25, or 50 bounded local games. Colors alternate and the existing chess core provides all local legality and game state.
- Version files are held only in browser memory and execute only through the existing isolated runner. The comparison result contains counts and technical outcomes, never source text, paths, URLs, runner messages, or server traffic.
- Version labels are local UI metadata with replace and remove controls. The comparison caps play at 50 games and 160 plies per game.
- Focused validation passed: 7 web tests across local comparison and Test Room UI; web typecheck passed.
- Files changed: `apps/web/package.json`, `pnpm-lock.yaml`, `apps/web/src/TestRoom.tsx`, `apps/web/src/local-version-match.ts`, `apps/web/src/local-version-match.test.ts`, and `apps/web/src/my-bot.css`.
- Stage 1 remains complete; this exact local V1/V2 work has 7 focused tests and uses only the existing isolated local runner.

## Post-release expansion — Stage 2 complete in current working tree

- Public sharing is integrated into eligible profiles, completed ranked match/replay surfaces, leaderboards, tournaments, live spectator pages, and Streamer view. It supports native share, copy fallback, X, Reddit, and Facebook. Focused share tests pass (3).
- Application-side title, description, canonical, Open Graph, and Twitter metadata helpers are present. Static SPA hosting still needs server/edge prerendering for crawler-specific dynamic metadata.

## Post-release expansion — Stream and Support implemented in current working tree

- `/stream/:matchId` uses only public spectator WebSocket state for live matches, reconnects with bounded backoff, falls back to completed public ranked match details, and has full, compact, board-only, and tournament layouts. It is isolated from the regular app shell for OBS capture. OBS instructions are in Help.
- `/support` supports validated HTTPS provider links for PayPal, Ko-fi, Buy Me a Coffee, and a generic support URL; no URLs are configured in source. Donations are optional and provide no advantage.
- Focused Stream tests pass (2); Support config tests pass (2). No new real-browser responsive pass has been run for these routes.

## Post-release expansion — Cloud Bot and Auto Rivalry implementation in progress

- Local Bot remains the default and source stays in browser memory. My Bot now has explicit Local Bot and Cloud Bot modes.
- Added explicit-consent Cloud upload UI, owner-authenticated metadata lifecycle endpoints, AES-256-GCM source encryption with owner/version AAD, a private S3-compatible SigV4 object adapter, 32 KB bounds, fail-closed configuration, metadata-only SQL, and an offline migration. New migrations: `apps/server/drizzle/0009_cloud_bot_storage.sql` and `0010_auto_rivalry_match_origin.sql`.
- Added a strict configured HTTPS executor contract with bounded input/output, shared BotInput/BotMove validation, request timeout, and generic source-free errors. A Cloud Bot turn driver consumes only authoritative turn requests and submits moves through `MatchService`; execution remains unavailable unless the external sandbox endpoint/token, private storage, and key are configured.
- Auto Rivalry now has durable per-version windows, row-locked candidate selection, expiring leases, active-match checks, five games per 24-hour window, a 15-minute cooldown, bounded retry backoff, repeated-failure disablement, and a provider-independent `runOnce()` invocation boundary. Production bootstrap invokes it every 30 seconds only when execution/storage/key configuration is complete.
- Automatic matches are ranked Blitz games created by the authoritative match engine and use existing settlement. Restarted active automatic matches resume with a fresh authoritative turn request; completed records reconcile scheduling state. The owner-only `/auto-rivalry/me` endpoint and Dashboard summary report 24-hour results, rating movement, pending settlements, and recent matches without source/version IDs.
- Offline migration `0011_auto_rivalry_scheduler.sql` adds durable scheduler state and backfills existing Cloud Bot versions. No production DB was contacted.
- Focused server tests: 20 passing across scheduling, execution, owner-only summary, and Cloud Bot lifecycle. Relevant web tests: 99 passing across 17 files. Affected web/server typechecks pass; these are focused results, not final workspace gates.
- Twitch/Kick OAuth and durable encrypted provider connection lifecycle are implemented, including a protected `/dashboard/streaming/:streamingStatus` callback status route. The frontend does not parse query strings for provider status; this preserves the credential/query privacy assertion.
- Added focused Auto Rivalry regressions for bounded quota/lease policy propagation, exponential capped retry, technical-failure attribution, repeated-failure disable threshold, success streak reset, and automated-match restart resumption with a fresh current-side turn request and unchanged FEN/history/clocks.
- Fixed a completion-order race: a delayed historical Auto Rivalry completion now updates scheduler rows only while they still point to that exact match, so it cannot clear a newer active match. Added a repository-level regression for this stale completion.
- Added policy/help text tests for local versus opt-in Cloud Bot source handling, OBS workflow, and unconfigured support state; added Dashboard coverage for truthful pending settlement display.
- Latest focused validation: web `App.test.tsx` 36/36, new privacy/help/support tests 3/3, web typecheck pass; Auto Rivalry scheduler/persistence + match restart tests 9/9, server typecheck pass. Earlier streaming integration tests passed 4/4. These are focused checks, not final workspace gates. No commit/tag has been created.
- Browser responsive review used a synthetic local API only (no staging/production access). Help, Streamer, Dashboard, Test Room, Cloud Bot, and Support were checked at 1440, 1024, 768, and 390 px; no horizontal overflow remains. The check found and fixed (a) Streamer’s 16:9 sizing forcing ~1,200 px content width on phones, and (b) Dashboard’s three narrow rating columns overflowing at 768 px. Both were rechecked after fixes.
- The repository scan found no unfinished approved source feature in non-test code. Remaining textual hits are deployment configuration placeholders in README, the explicitly temporary staging-only cookie policy in the staging handoff, and the actual short-lived registration continuation secret. Generic thrown errors are validation/fail-closed guards or sanitized stream limits, not unfinished features.
- Application route failure states and accessibility semantics were reviewed for the new surfaces; responsive browser checks used synthetic local data only. No hosting/deployment action has been performed.

## Current security and validation evidence

- No production database was contacted; Drizzle migrations were generated offline.
- Full current-working-tree checks passed: typecheck; all 395 workspace tests; build with exact approved staging origins as build-time values; production dependency audit with no known vulnerabilities; offline Drizzle snapshot check with `DATABASE_URL` removed; and `git diff --check`.
- Test counts: web 104, server 191, runner 56, bot API 34, chess core 5, protocol 5; total 395.
- Browser responsive review used synthetic local data only. Help, Streamer, Dashboard, Test Room, Cloud Bot, and Support were checked at 1440, 1024, 768, and 390 px; no horizontal overflow remains. Failure and status semantics were checked in the new flows. This was a manual review, not an automated accessibility certification.

## Final validation

- `corepack pnpm typecheck`: passed across all workspace packages.
- `corepack pnpm test`: 395 passed.
  - web: 104
  - server: 191
  - runner: 56
  - bot API: 34
  - chess core: 5
  - protocol: 5
- `corepack pnpm build`: passed with exact approved staging origins supplied as build-time values.
- `corepack pnpm audit --prod --audit-level high`: no known vulnerabilities.
- Production dependency audit: no known vulnerabilities.
- Offline Drizzle snapshot check: passed with `DATABASE_URL` absent; no database connection was made.
- Responsive browser smoke: passed for Help, Streamer, Dashboard, Test Room, Cloud Bot, and Support at 1440, 1024, 768, and 390 px; no horizontal overflow. Manual accessibility review only.
- `git diff --check`: passed before final review; rerun after documentation updates and before commit.

## Next exact task

1. Review the complete final diff and verify no secret, source blob, or unexpected generated file is included.
2. Rerun `git diff --check`, stage the intended Phase 9/community-expansion changes, create the requested local commit and annotated tag, then verify clean status.
3. Do not push or deploy. Production hosting/legal/secret provisioning and production smoke remain separate release gates; do not start another product phase.
