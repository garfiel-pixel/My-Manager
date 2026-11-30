-- 0043: central client-error logbook (owner 2026-11-30)
-- One row per distinct (page + action + redacted message). Repeats bump an
-- occurrence counter instead of creating a new row, so an error storm cannot
-- flood the logbook. A closed row that happens again reopens itself. The
-- device id is an opaque, browser-generated token used ONLY to auto-close a
-- fault when the same action succeeds on that same device later.

CREATE TABLE IF NOT EXISTS client_errors (
  id TEXT PRIMARY KEY,
  ts TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  page TEXT NOT NULL,
  action TEXT NOT NULL,
  msg TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  occurrences INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'open',
  closed_ts TEXT,
  closed_by TEXT,
  device TEXT,
  version TEXT
);

CREATE INDEX IF NOT EXISTS idx_client_errors_fingerprint ON client_errors (fingerprint);
CREATE INDEX IF NOT EXISTS idx_client_errors_status ON client_errors (status, last_seen);
CREATE INDEX IF NOT EXISTS idx_client_errors_device ON client_errors (device, status);
