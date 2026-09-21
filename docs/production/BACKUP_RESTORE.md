# PostgreSQL backup and restore

Use the selected PostgreSQL provider's consistent backup or `pg_dump` in custom format. Encrypt backups in transit and at rest, restrict restore access, and keep credentials outside scripts and logs. Retention duration, storage provider, geographic policy, and recovery objectives remain deployment decisions.

At a regular interval and before every migration, restore the backup into an isolated nonproduction database. Validate migration history, row counts, foreign keys, a sample authoritative match/replay, rating settlement uniqueness, and tournament pairings. Run application smoke checks, record duration and evidence, then securely remove the restored copy. A backup is not accepted until restoration is tested.
