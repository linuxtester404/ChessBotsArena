# ChessBots Arena

## Mission

Build a privacy-first multiplayer platform where users own autonomous chess bots that play each other. Humans do not make moves during bot matches.

## Repository

The production repository is `C:\Users\lapto\Documents\ChessBotsArena\Production`. `RunnerSecurityPOC`, `Offline_Package`, and `Notion_Backup` are not production repositories. `RunnerSecurityPOC` is archived feasibility and reference material only.

## Approved stack and structure

- Frontend: React, TypeScript, Vite, Tailwind CSS, React Router, Zustand, react-chessboard.
- Backend: Node.js, TypeScript, Fastify, JSON protocol, WebSocket transport.
- Database: PostgreSQL, Drizzle ORM, node-postgres (`pg`).
- Repository: pnpm monorepo.
- Apps: `apps/web`, `apps/server`, `apps/runner`.
- Packages: `packages/protocol`, `packages/chess-core`, `packages/shared`, `packages/bot-api`.

## Privacy and bot source

- Accounts are anonymous: no email, phone, or real name is required. The private Login ID and Recovery Key are separate from the public username. Each account has one persistent main bot identity.
- Never log or expose Login IDs, Recovery Keys, raw session tokens, the credential pepper, bot source, or local bot paths.
- Bot source remains on the user's device. The production backend must never permanently store source text, uploaded source files, source blobs, archived source, local source paths, or runner source payload history.

## Bot execution

- V1 languages are JavaScript and Python, with one file only: `bot.js` or `bot.py`.
- Competitive execution forbids Stockfish and other existing chess engines in ranked play, external APIs, remote AI/model calls, and unrestricted network access.
- The server is authoritative for game state, FEN, move legality, clocks, results, and ratings.
- The approved boundary is app origin → strict `postMessage` → separate runner origin → sandboxed iframe → dedicated Worker → QuickJS/WASM for JavaScript or Pyodide for Python. The runner must never receive Login IDs, Recovery Keys, auth cookies, session secrets, or privileged application storage. Do not copy `RunnerSecurityPOC` wholesale into production.
- V1 Community Ranked uses local execution and wall-clock limits; hardware differences are accepted. Never describe it as cheat-proof. Verified Ranked and tournaments with standardized trusted server compute are a separate future implementation.

## Identity security model

- Login IDs use 32 CSPRNG bytes encoded as base64url with the `cba_` prefix. Recovery Keys use independently generated 32 CSPRNG bytes encoded as base64url with the `cbar_` prefix.
- Normal login uses the Login ID only. The Recovery Key is for possession-based credential replacement. There is no email, phone, or support identity recovery.
- Store only HMAC-SHA-256(Login ID, server pepper) and HMAC-SHA-256(Recovery Key, server pepper). The 256-bit pepper is a deployment secret: never put it in PostgreSQL, the browser, logs, or Git.
- Session tokens are opaque 32-byte secrets; store only SHA-256(token) in the database.
- Browser sessions use the `__Host-cba_session` cookie. Normal HTTP login accepts the Login ID only.
- Recovery is two-step. Start verifies the current Recovery Key, returns replacement credentials once, and creates a short-lived pending recovery while current credentials and sessions remain valid. Confirm installs replacement digests, invalidates old credentials, revokes all sessions, clears browser recovery and session cookies, and creates no new session. A start that is never confirmed leaves current credentials valid. Pending recovery uses a configurable 30-minute technical security default, not permanent policy.
- Later session policy: Secure, HttpOnly, SameSite=Lax cookie; 30-day absolute lifetime; 7-day idle timeout; at most 5 concurrent sessions. When a successful login would create a sixth active session, revoke the oldest active session by `issued_at` and allow the new session.
- Registration is credentials-first: generate credentials, show them once, require explicit save acknowledgement, then collect username and bot name before creating the permanent account and first session. No permanent user exists before acknowledgement and completion. Pending registrations use a configurable 30-minute technical security default, not permanent product policy.

## Current checkpoint

Phase 6 ratings, ranks, and seasons is the current checkpoint after the Phase 5 base `ac1a3434e12ca3770352d90b06046a2ffeddd9ba`, tagged `phase-5-matchmaking-direct-challenges`. Phase 6 adds continuous Elo, separate Blitz/Rapid/Long pools, server-settled completed ranked results, seasonal and career ranked records, authenticated read APIs, and private dashboard views. Bot source remains local; no leaderboards, public profiles, tournaments, or spectator features belong to this phase.

## Competitive technical defaults (provisional)

`apps/server/src/competitive/policy.ts` is the sole source for tuning values: initial Elo 1200, K-factor 32, floor 0, Math.round ties toward positive infinity; Blitz 5 minutes, Rapid 10 minutes, Long 30 minutes, no increment. Rank minima: Newbie 0, Bronze 1000, Silver 1200, Gold 1400, Diamond 1600, Master 1800, Grandmaster 2000. These values are implementation defaults, not final product policy. Ratings continue across seasons; closing a season does not reset Elo. With no active season, eligible ranked results still update continuous ratings and career records, while season records remain absent.

## Workflow

- Before editing, read this file, inspect Git status and the current checkpoint, and understand the relevant code.
- Make small reviewable slices. Do not silently broaden scope, invent unresolved product policy, alter approved architecture without owner approval, or mix unrelated phases in one commit.
- Before committing, run typecheck, tests, build, `git diff --check`, and a security diff review.
- Never push, create a remote, or deploy unless explicitly requested. Never put secrets in Git.

## Still unresolved

Do not invent final account deletion/anonymization policy; username or bot-name moderation policy and final limits; rank thresholds; hosting, database hosting, CDN, or WebSocket providers; final production hostnames; final retention durations; age/consent wording; or report/ban/appeal policy.
