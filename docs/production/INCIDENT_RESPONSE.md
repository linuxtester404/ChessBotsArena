# Incident response

Preserve evidence without copying credentials, cookies, raw bot source, or database URLs. Record timestamps, release commit, request IDs, affected services, and authoritative database state. Restrict access and communicate only verified facts.

- **Credential/session:** rotate the server pepper only with a planned account-impact procedure; revoke affected sessions, investigate access, and never request user credentials.
- **Database outage or migration:** stop writes, keep readiness unavailable, preserve the failed state, and follow the tested restore or forward-repair plan.
- **Match integrity:** pause new competitive matches and settlement, preserve match/event rows, identify affected match IDs, and resume only after deterministic replay confirms state.
- **Rating settlement:** pause retries if corruption is possible; rely on unique match settlement records and reconcile from completed authoritative matches.
- **Runner concern:** disable competitive entry, preserve the affected release artifacts, verify origin/CSP/message boundaries, and never collect users' bot files.
- **Bot-source privacy:** disable the suspected path, limit access, identify exposure without reproducing source, and follow applicable notification obligations after legal review.

Recovery and public communication ownership, escalation contacts, and regulatory timelines are deployment TBDs.
