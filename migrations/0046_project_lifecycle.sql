-- 0046_project_lifecycle.sql
-- Server-enforced project lifecycle lock (linked-sync release).
--
-- status       active | planning | on-hold | completed | blocked | closed
-- locked       1 while the project is locked (on-hold, completed, blocked,
--              closed). Only an explicit owner reopen clears it. Existing
--              rows default to 0, so nobody is locked retroactively and a
--              100% task list never locks a project by itself.
-- locked_at    when the lock was applied.
-- lifecycle_rev monotonic counter incremented on every lifecycle change, so
--              a save can update status/lock only if it read the same value.
-- cloud_project_lifecycle is the append-only audit of lock, unlock (reopen)
--              and status transitions.
ALTER TABLE cloud_projects ADD COLUMN locked INTEGER NOT NULL DEFAULT 0;
ALTER TABLE cloud_projects ADD COLUMN locked_at TEXT;
ALTER TABLE cloud_projects ADD COLUMN lifecycle_rev INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS cloud_project_lifecycle (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL,
  action TEXT NOT NULL,
  actor_type TEXT,
  actor_label TEXT,
  from_status TEXT,
  to_status TEXT,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cloud_project_lifecycle_project ON cloud_project_lifecycle (project_id, id);
