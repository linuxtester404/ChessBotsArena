# Staging handoff

Updated 2026-09-21 after the staging auth cleanup pass.

## Live staging origins

- App: https://chessbots-arena-staging.pages.dev
- Runner: https://chessbots-arena-runner-staging.pages.dev
- API: https://api-staging-production-b35d.up.railway.app
- Neon: staging database is live and migrated; no credentials are recorded here.

## Validated

- Cloudflare Pages app and isolated runner are live.
- Railway API is live with the dedicated Neon database and migrations applied.
- `/health` and `/ready` return 200.
- Exact app-origin CORS, HTTPS headers, CSP, and runner isolation passed.
- Mobile landing action layout was corrected and published.

## Registration blocker

Root cause: the web request helper sent `Content-Type: application/json` for bodyless POST requests. Fastify rejected the empty JSON body before `/auth/register/start` reached the route handler, returning 500.

Fix: the helper now adds the JSON content type only when a request has a body. The server keeps exact origin checks, secure HttpOnly `__Host-` cookies, rate limiting, and the untrusted-proxy IP fallback.

Focused validation:

- Server registration/auth suite: 157 passing tests.
- Server typecheck: passed.
- Web typecheck and production build: passed.
- Real staging `POST /auth/register/start` without a body: 200.
- Real staging `/health`: 200.
- Real staging `/ready`: 200.

## Temporary staging cookie policy

- Railway staging uses the explicit `CBA_CROSS_SITE_COOKIES=true` setting so the current Pages-to-Railway topology can use `SameSite=None`.
- Secure, HttpOnly, `__Host-` names, `Path=/`, and no `Domain` remain mandatory.
- Production and same-site defaults remain `SameSite=Lax`; the cross-site override is production-environment-only and must not become the default.
- The current browser session still exposes the expected third-party-cookie limitation; registration continuation now gives a safe recovery message instead of implying a server-side expiry.

## Custom-domain transition plan

Do not activate DNS during this pass. The planned origins are:

- App: `https://staging.chessbotsarena.com`
- API: `https://api-staging.chessbotsarena.com`
- Runner: `https://runner-staging.chessbotsarena.com`

After those origins are configured and verified, set `CBA_CROSS_SITE_COOKIES=false` (or remove the staging override) and keep the normal `SameSite=Lax` policy.

## Remaining staging checklist

- Run the approved real-browser registration/login/recovery and bot smoke flows.
- Configure and verify Better Stack monitoring and the encrypted backup/restore drill.
- Complete the final staging release review before any production work.
- Register/add `chessbotsarena.com`, then configure the three staging subdomains above before repeating authenticated browser smoke.
- No production deployment has been performed.

## Repository state

- Branch: `staging-release` (local only; no push or remote created).
- Working tree: clean after this cleanup commit.
- No secrets are recorded here.

## Next exact task

Next exact task: register/add `chessbotsarena.com`, configure `staging`, `api-staging`, and `runner-staging`, then switch `CBA_CROSS_SITE_COOKIES` off and repeat authenticated browser smoke. Do not begin production launch.
