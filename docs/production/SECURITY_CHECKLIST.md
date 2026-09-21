# Security checklist

- Exact HTTPS app and runner origins use separate hostnames; postMessage checks origin, window, schema and random run ID.
- Secure HttpOnly SameSite=Lax host-only cookies; no credentials in URLs, browser storage, logs, or realtime messages.
- State-changing HTTP and all WebSocket upgrades check the exact app origin; no wildcard CORS.
- API headers, bounded bodies, strict protocol messages, WebSocket payload/connection/rate limits, heartbeat and reconnect are verified.
- PostgreSQL constraints, migrations, readiness, backup restore and exactly-once rating settlement are reviewed.
- Public reads omit private identity fields, unranked private matches, bot source, local paths and runner internals.
- Dependency audit findings are triaged for actual runtime exposure; no blind major upgrades.
- App/runner CSPs and TLS/HSTS are inspected at the deployed edge. Proxy trust stays disabled until topology is approved.
