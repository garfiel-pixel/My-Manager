-- 0045: PPC and GOJEP applicant tool (owner 2026-12-01)
-- One row per applicant plan. Anonymous plans are keyed by a server-issued
-- id and protected by a bearer secret whose SHA-256 hash is stored here.
-- The operator reads every row through the owner session; nobody else can.
--
-- Retention: archived applicants are purged after 24 months by the daily
-- scheduled sweep. The privacy notice states this.

CREATE TABLE IF NOT EXISTS ppc_applicants (
  id            TEXT PRIMARY KEY,
  short_code    TEXT NOT NULL UNIQUE,
  display_name  TEXT NOT NULL,
  track         TEXT NOT NULL,
  grade         TEXT,
  startup       INTEGER NOT NULL DEFAULT 1,
  holdings      TEXT NOT NULL,
  holdings_meta TEXT,
  state         TEXT NOT NULL,
  contact_email TEXT,
  contact_phone TEXT,
  account_id    TEXT,
  status        TEXT NOT NULL DEFAULT 'active',
  secret_hash   TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ppc_events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  applicant_id TEXT NOT NULL,
  type         TEXT NOT NULL,
  phase_id     TEXT,
  item_id      TEXT,
  actor        TEXT NOT NULL,
  detail       TEXT,
  created_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ppc_help_requests (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  applicant_id TEXT NOT NULL,
  phase_id     TEXT,
  message      TEXT NOT NULL,
  contact      TEXT,
  status       TEXT NOT NULL DEFAULT 'open',
  created_at   TEXT NOT NULL,
  contacted_at TEXT,
  resolved_at  TEXT
);

CREATE TABLE IF NOT EXISTS ppc_operator_notes (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  applicant_id TEXT NOT NULL,
  phase_id     TEXT,
  body         TEXT NOT NULL,
  author       TEXT NOT NULL,
  created_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ppc_accounts (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  role          TEXT NOT NULL DEFAULT 'applicant_user',
  created_at    TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS ppc_content_versions (
  version      TEXT PRIMARY KEY,
  published_at TEXT NOT NULL,
  verified_on  TEXT NOT NULL,
  published_by TEXT NOT NULL,
  notes        TEXT
);

CREATE INDEX IF NOT EXISTS idx_ppc_applicants_updated ON ppc_applicants (updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_ppc_applicants_track ON ppc_applicants (track, status);
CREATE INDEX IF NOT EXISTS idx_ppc_events_applicant ON ppc_events (applicant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ppc_help_status ON ppc_help_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ppc_help_applicant ON ppc_help_requests (applicant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ppc_notes_applicant ON ppc_operator_notes (applicant_id, created_at DESC);

INSERT OR IGNORE INTO ppc_content_versions (version, published_at, verified_on, published_by, notes)
VALUES ('2026-12-01', '2026-12-01T00:00:00.000Z', '2026-12-01', 'owner', 'Initial PPC and GOJEP applicant tool');
