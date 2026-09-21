# Release and smoke checklist

## Automated gate

Run install with frozen lockfile, typecheck, tests, build, dependency audit, and `git diff --check`. Review built artifacts for secrets, local paths, source maps, test fixtures, and bot source.

## Manual smoke test

- Register, save credentials, sign in/out, validate session expiry behavior, and complete two-step recovery.
- Load local JavaScript and Python bots, validate both, and run the Test Room. Confirm source never appears in network requests.
- Queue and cancel; send/decline/accept a direct challenge; complete one authoritative unranked and ranked match.
- Confirm only the ranked match settles, then inspect history, replay, public bot profile and all rating pools on leaderboards.
- Register a test tournament, complete Swiss and knockout paths including a draw rematch, restart the server, and verify no duplicate advancement.
- Spectate an active tournament match, react, predict before move one, verify prediction locks, and verify a private match cannot be spectated.
- Check 1440px, 768px and 390px layouts, keyboard focus, labels, status announcements, error/empty states, reconnect, 404, Rules, Privacy, Terms and Help.
- Confirm `/health` and `/ready`, safe request logs, backup restoration evidence, monitoring alerts, and rollback ownership.

Do not deploy until every item has an owner and evidence. Public legal text, contacts, retention, hosting, DNS, TLS, backups and monitoring require final operator decisions.
