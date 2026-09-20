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

Run the brief's final typecheck, tests, build, and diff checks. Preserve command exit codes and poll returned process sessions until completion. Record exact test counts per package without double-counting embedded suites. Include new files in review; ordinary git diff omits untracked files. Confirm forbidden paths have no diff.

If commit/tag creation is explicitly authorized and all required gates pass, stage an explicit file list, check the staged diff, create the exact requested commit and annotated tag, and verify tag target and clean status. Never move an existing checkpoint tag or push without authorization. If a gate fails or requirements conflict, report the concrete evidence and leave the checkpoint uncommitted.

Keep the report proportional to the brief. State real results, limitations, commit/tag if created, and the next-phase stop boundary. Do not encode old commit hashes, domains, test counts, or project policies as universal defaults.
