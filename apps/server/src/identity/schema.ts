import { index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'

// Approved (2026-09-19) identity schema.
//
// Security invariants encoded here:
// - No column can hold bot source (no blob/text overflow columns for code).
// - Credentials are stored only as HMAC-SHA-256 digests (server-peppered);
//   no plaintext/recoverable representation exists anywhere.
// - Sessions store only SHA-256 token digests; raw tokens never reach the DB.
// - Tombstone-capable account record: `status` + nullable `deleted_at`.

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    /** HMAC-SHA-256(Login ID, server pepper), base64url. Unique per account. */
    loginIdDigest: text('login_id_digest').notNull(),
    /** HMAC-SHA-256(Recovery Key, server pepper), base64url. Unique per account. */
    recoveryKeyDigest: text('recovery_key_digest').notNull(),
    /** Permanent in V1; uniqueness/moderation rules remain configurable. */
    username: text('username').notNull(),
    /** Permanent public bot name, separate concept from username. */
    botName: text('bot_name').notNull(),
    /** Tombstone-capable lifecycle state (active | deleted ...). */
    status: text('status').notNull().default('active'),
    /** Set only when an approved deletion policy is later implemented. */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('users_login_id_digest_idx').on(table.loginIdDigest),
    uniqueIndex('users_recovery_key_digest_idx').on(table.recoveryKeyDigest),
    uniqueIndex('users_username_idx').on(table.username),
  ],
)

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** SHA-256(session token), base64url. Raw tokens are never stored. */
    tokenDigest: text('token_digest').notNull(),
    /** When the session was issued. Kept distinct from created_at (row insert).
     * Lifecycle behavior itself is implemented in a later phase. */
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    /** Absolute expiry: now + 30 days. */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('sessions_token_digest_idx').on(table.tokenDigest),
    index('sessions_user_id_idx').on(table.userId),
  ],
)

/** Credentials-first registration bridge. It never holds raw credentials. */
export const pendingRegistrations = pgTable(
  'pending_registrations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    loginIdDigest: text('login_id_digest').notNull(),
    recoveryKeyDigest: text('recovery_key_digest').notNull(),
    continuationTokenDigest: text('continuation_token_digest').notNull(),
    credentialsAcknowledgedAt: timestamp('credentials_acknowledged_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('pending_registrations_continuation_token_digest_idx').on(table.continuationTokenDigest),
    index('pending_registrations_expires_at_idx').on(table.expiresAt),
  ],
)

/** Two-step recovery bridge. It stores only replacement and continuation digests. */
export const pendingRecoveries = pgTable(
  'pending_recoveries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    newLoginIdDigest: text('new_login_id_digest').notNull(),
    newRecoveryKeyDigest: text('new_recovery_key_digest').notNull(),
    continuationTokenDigest: text('continuation_token_digest').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('pending_recoveries_user_id_idx').on(table.userId),
    uniqueIndex('pending_recoveries_continuation_token_digest_idx').on(table.continuationTokenDigest),
    index('pending_recoveries_expires_at_idx').on(table.expiresAt),
  ],
)

/** One rolling window per scope and privacy-preserving key digest. */
export const authRateLimits = pgTable(
  'auth_rate_limits',
  {
    scope: text('scope').notNull(),
    keyDigest: text('key_digest').notNull(),
    windowStartedAt: timestamp('window_started_at', { withTimezone: true }).notNull(),
    count: integer('count').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.scope, table.keyDigest], name: 'auth_rate_limits_scope_key_digest_pk' })],
)
