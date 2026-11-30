-- 0044_client_error_kinds.sql
-- The logbook started with one flat "error" row. The relay now classifies a
-- fault so the owner can triage: an 'exception' is a crash, a 'resource' is a
-- deploy problem, a 'handled' row is a product problem the app refused in
-- words, 'console' is usually a library complaining.
--
-- The column is additive with a constant default, so every row written before
-- this migration keeps a valid kind and nothing has to be rewritten.
ALTER TABLE client_errors ADD COLUMN kind TEXT NOT NULL DEFAULT 'exception';

CREATE INDEX IF NOT EXISTS idx_client_errors_kind ON client_errors (kind, status, last_seen);
