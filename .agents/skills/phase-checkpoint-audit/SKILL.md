---
name: phase-checkpoint-audit
description: Finish a scoped repository phase with missing regression tests, an evidence-based security review, validation, and an explicitly authorized commit and tag. Use for checkpoint audit briefs, especially browser runner integration.
---

Read the repository AGENTS.md and the current phase brief. Establish the requested baseline and inspect tracked, staged, and untracked changes. Prior reports are claims to verify, not proof. Preserve unrelated user changes and the brief's stop boundary.

Turn missing requirements into focused behavioral tests. Test asynchronous races: readiness before data transfer, malformed messages, wrong origin/window/runId, cancellation during file reads, replacement during execution, and disposal while a result is pending. Add fixes only for demonstrated defects; preserve canonical shared types and the approved execution boundary.

For iframe runners, check browser semantics beyond mocks. An iframe with only allow-scripts has an opaque origin; exact-origin messaging and Worker loading cannot be assumed to work. Document any necessary sandbox correction, enforce a separate configured host, and preserve host-only auth-cookie isolation (ports alone do not isolate cookies). Never solve this by wildcard messages or executing guest source in the host realm. QuickJS interruption supplements host Worker termination; it does not replace it.

Review data flow, not merely dangerous-word searches: source and credentials must not reach logs, storage, URLs, unrelated transports, or raw UI errors. Keep selected files local and invalidate stale results. Production bundling must emit the trusted Worker and required WASM assets. Report browser behavior only if actually observed; mocked tests and successful builds do not prove a browser smoke test.

For Pyodide, audit deny lists through `__import__`, `sys.modules`, and
`importlib`, and treat Python-level filtering as defense in depth. The primary
containment boundary remains separate origin, dedicated Worker, fresh runtime,
no secrets, strict messages, and hard Worker termination. Real tests that
create several fresh Pyodide runtimes may need a larger per-test Vitest
timeout; never confuse that test allowance with the production bot timeout.

For dual-runtime local test rooms, keep source component-local, run fixtures
sequentially, allocate a fresh bridge/Worker/runtime for every fixture, and
report only bounded fixture results. Keep test-room readiness ephemeral and
label contract fixtures separately from server-authoritative chess legality.

For authoritative realtime matches, serialize every mutation per match and
test simultaneous valid, invalid, duplicate, stale, and wrong-participant
submissions. Account for clocks with an injectable monotonic clock; debit time
before applying moves, and determine results only from server chess state.
Every connection-state change that advances the server sequence invalidates
old turn submissions. After reconnect, send the current state and issue a
fresh turn request with the new sequence only to the current side, unless the
match has completed. Reject proposals carrying the pre-reconnect sequence.
Resync must never accept client FEN, clocks, result, or side to move. Keep
realtime schemas strict and bounded, authenticate the cookie and exact origin,
and carry only BotMove plus correlation fields from the local runner to server.
Cancel local runs when a newer authoritative state arrives; never transmit bot
source or credentials. Verify these invariants through domain, transport, and
client regression tests before final validation.

For matchmaking and direct challenges, serialize queue and challenge transitions
through one service lock (or equivalent database transaction), consume both
queue rows before creating the single authoritative match, and recheck account
eligibility inside that critical section. Test enqueue/cancel races, duplicate
entries, challenge accept races, and acceptance versus queue pairing. Persist
matches and move history without source or credentials; on restart restore
sequence, FEN, clocks, and completed results. A safe Community Mode policy may
pause active clocks during downtime, but it must be explicit and must never
replay a move or accept a pre-restart correlation. Keep public opponent search
bounded to username and bot name, and treat account sockets as notification
channels rather than queue identities.
On active-match reconstruction, advance the authoritative sequence and rotate
the turn correlation before accepting any client proposal; this invalidates
messages captured before the process restart while preserving FEN and clocks.

For competitive progression, persist the ranked/unranked mode and pool on the
server-owned match before play. Read completed results from durable match rows,
never from client score or rating claims. Settle both players, immutable rating
events, career totals, and active-season totals in one transaction. Lock the
match row as the idempotency gate, enforce a unique settlement key on match ID,
then create and lock the two profile rows in sorted participant order. Test
duplicate delivery, concurrent settlements sharing a player, rollback after a
failure, and retry after restart. Do not let a failed rating write reverse a
completed chess result; scan eligible unsettled matches for later retry. Check
that the scan excludes ineligible matches so an early batch cannot starve valid
results. Verify pool isolation, provisional rank-policy centralization, one
active-season database constraint, continuous ratings across seasons, and
honest pending/unestablished UI states. A transaction-shaped test store checks
domain behavior; a live PostgreSQL lock test requires a separate nonproduction
database and must not be claimed when only offline structural tests ran.
Assign season statistics using the durable match completion time and the
season's recorded activation/completion window; using retry time can move a
delayed result into the wrong season. A completion message can reach the client
just before the durable match row is visible, so a ranked rating read should
return pending during that short gap and retry without fabricating a delta.
Read ratings, active-season totals, and career totals in one repeatable-read,
read-only database transaction. Check the installed ORM's actual transaction
config keys; an unsupported flag may be silently ignored even when an `any`
typed adapter compiles. Test the requested isolation/access mode and a
concurrent-write simulation before claiming a coherent profile response.

For public records, build dedicated read models over completed authoritative
match snapshots. Keep unranked matches owner-visible unless policy explicitly
allows public access. Bound history and leaderboard pages, validate cursors and
filters, and use deterministic leaderboard ordering (rating, rated-match count,
stable public ID). Persist the initial FEN so replay can reconstruct from the
authoritative start position; validate every stored move and resulting FEN on
the server before exposing a replay. Never spread identity, rating, or match
rows directly into public JSON: omit credentials, digests, sessions, source,
local paths, and runner metadata. Test malformed history, deleted identities,
private unranked access, public ranked detail, pending rating display, and
responsive accessible replay controls.

For tournament and spectator phases, keep pairing rules in a domain service and
persist the normalized tournament, participant, round, and pairing records
through an explicit repository. Restore before scheduling progression so a
restart cannot duplicate rounds, byes, matches, rematches, or advancement.
Official pairings must call the existing authoritative MatchService and consume
its durable completion snapshots. Community bot metadata may include only a
bounded declared version and non-reconstructive fingerprint; never persist bot
source. Public spectator transport is a separate read-only channel: exact
origin, bounded fixed reactions, no participant turn requests, and no BotMove
acceptance. Predictions are authenticated white/black selections, changeable
only before the first authoritative move; derive lock state from server history,
keep one row per account and match, and never expose money, odds, rewards, or
prediction data to the match engine.

Run the brief's final typecheck, tests, build, and diff checks. Preserve command exit codes and poll returned process sessions until completion. Record exact test counts per package without double-counting embedded suites. Include new files in review; ordinary git diff omits untracked files. Confirm forbidden paths have no diff.

If commit/tag creation is explicitly authorized and all required gates pass, stage an explicit file list, check the staged diff, create the exact requested commit and annotated tag, and verify tag target and clean status. Never move an existing checkpoint tag or push without authorization. If a gate fails or requirements conflict, report the concrete evidence and leave the checkpoint uncommitted.

Keep the report proportional to the brief. State real results, limitations, commit/tag if created, and the next-phase stop boundary. Do not encode old commit hashes, domains, test counts, or project policies as universal defaults.
