# Database migrations

1. Stop writes or enter a documented maintenance window. Record the release commit and migration journal.
2. Create and verify a pre-migration backup using the backup runbook.
3. From the server workspace, run `corepack pnpm exec drizzle-kit migrate` with `DATABASE_URL` supplied by the secret manager. Never place it in a command transcript.
4. If migration fails, stop the release. Preserve logs without credentials, restore the pre-migration backup into an isolated database, diagnose, and prepare a reviewed forward migration. Do not edit an applied migration.
5. Confirm `/ready`, registration/login, one unranked match, one ranked settlement, history, and tournament reads. Compare the migration journal and expected indexes/constraints.

Rollback is restore plus application rollback when a forward repair is unsafe. Test the exact procedure against a nonproduction copy before launch.
