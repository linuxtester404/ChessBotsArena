# Deployment readiness

This repository is a release candidate, not a deployed service. Before launch, select the app, runner, PostgreSQL, backup, secret-management, and monitoring providers; configure DNS and TLS; obtain legal review; and provide support/contact details.

Build the app with `VITE_RUNNER_ORIGIN` and runner with `VITE_APP_ORIGIN`. They must be exact HTTPS origins on separate hostnames. The runner receives no app cookies or account storage. Serve the app with a CSP that permits only its own scripts/styles, its own HTTPS/WSS API, and `frame-src` for the exact runner origin. Serve the runner with a CSP limited to its own scripts, workers and WASM plus `frame-ancestors` for the exact app origin. Do not enable COOP/COEP until a browser test proves both runtimes and the cross-origin iframe still work; current runtimes do not require shared memory.

The server rejects unsafe production configuration. Keep proxy trust disabled until the exact proxy hop or CIDR is known. The current tournament actor and in-memory WebSocket registry require one server process; horizontal scaling needs distributed coordination before use.

## Staging tournament operator

Temporary tournament provisioning exists only when `CBA_DEPLOYMENT_TIER=staging`, `CBA_APP_ORIGIN=https://staging.chessbotsarena.com`, `CBA_STAGING_TOURNAMENT_OPERATOR_ENABLED=true`, and `CBA_STAGING_TOURNAMENT_OPERATOR_TOKEN` is a 32-byte base64url secret. Keep these variables on the existing staging API service only. Production defaults leave the operator disabled; a production tier or any other app origin cannot enable it. Generate the token into Railway's secret variable store, never source control, logs, or a browser.

The bearer-authenticated `POST /operator/staging/tournaments` accepts only event name, description and rating pool, and always creates a two-participant, one-round Swiss event with a two-person knockout. Protected operator routes open registration and start the event. Register each participant through the ordinary signed-in tournament registration route. Pairing, games, standings and advancement remain owned by `TournamentService` and the authoritative match flow. Remove the staging token and disable the flag after validation.

Required release evidence: CI green, dependency audit reviewed, migrations backed up and applied, `/health` returns 200, `/ready` returns 200, both origins have expected headers, and the smoke checklist passes.
