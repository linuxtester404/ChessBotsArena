import { boolean, check, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'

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

/** Durable authoritative match metadata. Bot source is intentionally absent. */
export const matches = pgTable(
  'matches',
  {
    id: uuid('id').primaryKey(),
    whiteUserId: uuid('white_user_id').notNull().references(() => users.id),
    blackUserId: uuid('black_user_id').notNull().references(() => users.id),
    initialFen: text('initial_fen').notNull().default('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'),
    fen: text('fen').notNull(),
    sideToMove: text('side_to_move').notNull(),
    clocks: jsonb('clocks').notNull(),
    status: text('status').notNull(),
    result: text('result'),
    reason: text('reason'),
    mode: text('mode').notNull().default('unranked'),
    ratingPool: text('rating_pool'),
    origin: text('origin').notNull().default('manual'),
    whiteCloudVersionId: uuid('white_cloud_version_id'),
    blackCloudVersionId: uuid('black_cloud_version_id'),
    sequence: integer('sequence').notNull(),
    turnStartedAt: timestamp('turn_started_at', { withTimezone: true }),
    turnId: text('turn_id'),
    seed: text('seed'),
    readyWhite: boolean('ready_white').notNull().default(false),
    readyBlack: boolean('ready_black').notNull().default(false),
    invalidWhite: integer('invalid_white').notNull().default(0),
    invalidBlack: integer('invalid_black').notNull().default(0),
    failuresWhite: integer('failures_white').notNull().default(0),
    failuresBlack: integer('failures_black').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('matches_white_user_idx').on(table.whiteUserId), index('matches_black_user_idx').on(table.blackUserId), index('matches_status_idx').on(table.status), index('matches_completed_idx').on(table.completedAt, table.id), check('matches_rating_classification_check', sql`(${table.mode} = 'unranked' AND ${table.ratingPool} IS NULL) OR (${table.mode} = 'ranked' AND ${table.ratingPool} IN ('blitz', 'rapid', 'long'))`), check('matches_origin_check', sql`${table.origin} IN ('manual', 'auto-rivalry')`), check('matches_cloud_origin_check', sql`(${table.origin} = 'manual' AND ${table.whiteCloudVersionId} IS NULL AND ${table.blackCloudVersionId} IS NULL) OR (${table.origin} = 'auto-rivalry' AND ${table.whiteCloudVersionId} IS NOT NULL AND ${table.blackCloudVersionId} IS NOT NULL)`) ],
)

export const matchMoves = pgTable(
  'match_moves',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    matchId: uuid('match_id').notNull().references(() => matches.id, { onDelete: 'cascade' }),
    ply: integer('ply').notNull(),
    move: jsonb('move').notNull(),
    fen: text('fen').notNull(),
    clocks: jsonb('clocks').notNull(),
    sequence: integer('sequence').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
  },
  (table) => [uniqueIndex('match_moves_match_ply_idx').on(table.matchId, table.ply)],
)

export const matchmakingQueue = pgTable(
  'matchmaking_queue',
  {
    userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
    mode: text('mode').notNull(),
    ratingPool: text('rating_pool'),
    enqueuedAt: timestamp('enqueued_at', { withTimezone: true }).notNull(),
  },
  (table) => [index('matchmaking_queue_mode_time_idx').on(table.mode, table.enqueuedAt)],
)

export const challenges = pgTable(
  'challenges',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    challengerId: uuid('challenger_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    challengedId: uuid('challenged_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    mode: text('mode').notNull(),
    ratingPool: text('rating_pool'),
    status: text('status').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    matchId: uuid('match_id').references(() => matches.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('challenges_challenged_status_idx').on(table.challengedId, table.status), index('challenges_challenger_status_idx').on(table.challengerId, table.status)],
)

/** Continuous Elo profile. One row per account and pool. */
export const ratingProfiles = pgTable('rating_profiles', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  pool: text('pool').notNull(),
  rating: integer('rating').notNull(),
  matches: integer('matches').notNull().default(0),
  wins: integer('wins').notNull().default(0),
  draws: integer('draws').notNull().default(0),
  losses: integer('losses').notNull().default(0),
  lastRatedAt: timestamp('last_rated_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [primaryKey({ columns: [table.userId, table.pool], name: 'rating_profiles_user_pool_pk' }), index('rating_profiles_pool_rating_idx').on(table.pool, table.rating, table.userId), check('rating_profiles_pool_check', sql`${table.pool} IN ('blitz', 'rapid', 'long')`), check('rating_profiles_rating_check', sql`${table.rating} >= 0`)])

export const seasons = pgTable('seasons', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
  status: text('status').notNull().default('scheduled'),
  activatedAt: timestamp('activated_at', { withTimezone: true }),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex('seasons_one_active_idx').on(table.status).where(sql`status = 'active'`), check('seasons_status_check', sql`${table.status} IN ('scheduled', 'active', 'completed')`), check('seasons_dates_check', sql`${table.startsAt} < ${table.endsAt}`)])

export const ratingSettlements = pgTable('rating_settlements', {
  matchId: uuid('match_id').primaryKey().references(() => matches.id),
  pool: text('pool').notNull(),
  seasonId: uuid('season_id').references(() => seasons.id),
  settledAt: timestamp('settled_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index('rating_settlements_season_idx').on(table.seasonId)])

export const ratingEvents = pgTable('rating_events', {
  matchId: uuid('match_id').notNull().references(() => ratingSettlements.matchId),
  userId: uuid('user_id').notNull().references(() => users.id),
  pool: text('pool').notNull(),
  before: integer('before').notNull(),
  after: integer('after').notNull(),
  delta: integer('delta').notNull(),
  opponentBefore: integer('opponent_before').notNull(),
  score: integer('score_half_points').notNull(),
  seasonId: uuid('season_id').references(() => seasons.id),
  settledAt: timestamp('settled_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [primaryKey({ columns: [table.matchId, table.userId], name: 'rating_events_match_user_pk' }), index('rating_events_user_time_idx').on(table.userId, table.settledAt)])

export const seasonStats = pgTable('season_stats', {
  seasonId: uuid('season_id').notNull().references(() => seasons.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  pool: text('pool').notNull(),
  matches: integer('matches').notNull().default(0),
  wins: integer('wins').notNull().default(0),
  draws: integer('draws').notNull().default(0),
  losses: integer('losses').notNull().default(0),
}, (table) => [primaryKey({ columns: [table.seasonId, table.userId, table.pool], name: 'season_stats_season_user_pool_pk' })])

export const careerStats = pgTable('career_stats', {
  userId: uuid('user_id').primaryKey().references(() => users.id),
  matches: integer('matches').notNull().default(0),
  wins: integer('wins').notNull().default(0),
  draws: integer('draws').notNull().default(0),
  losses: integer('losses').notNull().default(0),
})

// Tournament records deliberately store declared metadata only. Bot source, files,
// paths, and runner payloads never cross this persistence boundary.
export const tournaments = pgTable('tournaments', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  status: text('status').notNull().default('draft'),
  ratingPool: text('rating_pool').notNull(),
  maxParticipants: integer('max_participants').notNull(),
  swissRounds: integer('swiss_rounds').notNull(),
  knockoutSize: integer('knockout_size').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  registrationOpenedAt: timestamp('registration_opened_at', { withTimezone: true }),
  startedAt: timestamp('started_at', { withTimezone: true }),
  completedAt: timestamp('completed_at', { withTimezone: true }),
}, (table) => [check('tournaments_status_check', sql`${table.status} IN ('draft', 'registration', 'active', 'completed', 'cancelled')`), check('tournaments_pool_check', sql`${table.ratingPool} IN ('blitz', 'rapid', 'long')`), check('tournaments_capacity_check', sql`${table.maxParticipants} BETWEEN 2 AND 64`)])

export const tournamentParticipants = pgTable('tournament_participants', {
  tournamentId: uuid('tournament_id').notNull().references(() => tournaments.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  declaredVersion: text('declared_version').notNull().default(''),
  sourceFingerprint: text('source_fingerprint').notNull().default(''),
  registeredAt: timestamp('registered_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [primaryKey({ columns: [table.tournamentId, table.userId], name: 'tournament_participants_pk' }), index('tournament_participants_user_idx').on(table.userId)])

export const tournamentRounds = pgTable('tournament_rounds', {
  id: uuid('id').defaultRandom().primaryKey(),
  tournamentId: uuid('tournament_id').notNull().references(() => tournaments.id, { onDelete: 'cascade' }),
  stage: text('stage').notNull(),
  number: integer('number').notNull(),
  status: text('status').notNull().default('pending'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
}, (table) => [uniqueIndex('tournament_rounds_stage_number_idx').on(table.tournamentId, table.stage, table.number), check('tournament_rounds_stage_check', sql`${table.stage} IN ('swiss', 'knockout')`)])

export const tournamentPairings = pgTable('tournament_pairings', {
  id: uuid('id').defaultRandom().primaryKey(),
  tournamentId: uuid('tournament_id').notNull().references(() => tournaments.id, { onDelete: 'cascade' }),
  roundId: uuid('round_id').notNull().references(() => tournamentRounds.id, { onDelete: 'cascade' }),
  whiteUserId: uuid('white_user_id').notNull().references(() => users.id),
  blackUserId: uuid('black_user_id').references(() => users.id),
  matchId: uuid('match_id').references(() => matches.id),
  result: text('result'),
  winnerUserId: uuid('winner_user_id').references(() => users.id),
  status: text('status').notNull().default('pending'),
  rematchOfId: uuid('rematch_of_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
}, (table) => [uniqueIndex('tournament_pairings_match_idx').on(table.matchId), index('tournament_pairings_tournament_round_idx').on(table.tournamentId, table.roundId), check('tournament_pairings_status_check', sql`${table.status} IN ('pending', 'active', 'completed', 'bye', 'rematch')`)])

export const tournamentPredictions = pgTable('tournament_predictions', {
  matchId: uuid('match_id').notNull().references(() => matches.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  side: text('side').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [primaryKey({ columns: [table.matchId, table.userId], name: 'tournament_predictions_pk' }), check('tournament_predictions_side_check', sql`${table.side} IN ('white', 'black')`)])

/** Encrypted Cloud Bot object metadata only. Plaintext source has no SQL column. */
export const cloudBotVersions = pgTable('cloud_bot_versions', {
  id: uuid('id').primaryKey(),
  ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  label: text('label').notNull(),
  language: text('language').notNull(),
  checksum: text('checksum').notNull(),
  objectKey: text('object_key').notNull(),
  sourceBytes: integer('source_bytes').notNull(),
  enabled: boolean('enabled').notNull().default(false),
  autoRivalry: boolean('auto_rivalry').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('cloud_bot_versions_owner_created_idx').on(table.ownerId, table.createdAt),
  uniqueIndex('cloud_bot_versions_one_enabled_idx').on(table.ownerId).where(sql`${table.enabled} = true`),
  check('cloud_bot_versions_language_check', sql`${table.language} IN ('javascript', 'python')`),
  check('cloud_bot_versions_size_check', sql`${table.sourceBytes} BETWEEN 1 AND 32768`),
  check('cloud_bot_versions_checksum_check', sql`${table.checksum} ~ '^[0-9a-f]{64}$'`),
  check('cloud_bot_versions_label_check', sql`length(${table.label}) BETWEEN 1 AND 64`),
])

/** Durable scheduling limits and leases for opt-in unattended Cloud Bot matches. */
export const autoRivalryState = pgTable('auto_rivalry_state', {
  cloudBotVersionId: uuid('cloud_bot_version_id').primaryKey().references(() => cloudBotVersions.id, { onDelete: 'cascade' }),
  ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  windowStartedAt: timestamp('window_started_at', { withTimezone: true }).notNull().defaultNow(),
  scheduledInWindow: integer('scheduled_in_window').notNull().default(0),
  nextEligibleAt: timestamp('next_eligible_at', { withTimezone: true }).notNull().defaultNow(),
  failureCount: integer('failure_count').notNull().default(0),
  lastCompletedMatchId: uuid('last_completed_match_id').references(() => matches.id, { onDelete: 'set null' }),
  leaseToken: text('lease_token'),
  leaseUntil: timestamp('lease_until', { withTimezone: true }),
  activeMatchId: uuid('active_match_id').references(() => matches.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index('auto_rivalry_state_eligible_idx').on(table.nextEligibleAt, table.leaseUntil), index('auto_rivalry_state_owner_idx').on(table.ownerId), check('auto_rivalry_state_counts_check', sql`${table.scheduledInWindow} >= 0 AND ${table.failureCount} >= 0`)])

/** Provider OAuth tokens are encrypted before persistence; this table contains no raw tokens. */
export const streamingConnections = pgTable('streaming_connections', {
  id: uuid('id').defaultRandom().primaryKey(),
  ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  provider: text('provider').notNull(),
  externalUserId: text('external_user_id').notNull(),
  displayName: text('display_name').notNull(),
  encryptedTokens: text('encrypted_tokens').notNull(),
  connectedAt: timestamp('connected_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex('streaming_connections_owner_provider_idx').on(table.ownerId, table.provider), check('streaming_connections_provider_check', sql`${table.provider} IN ('twitch', 'kick')`), check('streaming_connections_encrypted_tokens_check', sql`length(${table.encryptedTokens}) <= 24576`)])

/** Single-use, short-lived OAuth correlation state; only a digest of state is stored. */
export const pendingStreamingOAuth = pgTable('pending_streaming_oauth', {
  stateDigest: text('state_digest').primaryKey(),
  ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  provider: text('provider').notNull(),
  verifierCiphertext: text('verifier_ciphertext').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}, (table) => [index('pending_streaming_oauth_expiry_idx').on(table.expiresAt), check('pending_streaming_oauth_provider_check', sql`${table.provider} IN ('twitch', 'kick')`)])
