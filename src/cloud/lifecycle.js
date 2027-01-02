/* ============================================================
   PROJECT LIFECYCLE + LOCK (linked-sync release)
   ------------------------------------------------------------
   The lifecycle is a property of the PROJECT, never of a task or a
   percentage. It lives in D1 on cloud_projects and is enforced at commit
   time on the server; a client snapshot can never unlock a project.

   States:
     active     - normal editing
     planning   - normal editing
     blocked    - locked (waiting on something external)
     on-hold    - locked
     completed  - locked (reached deliberately, never by 100% tasks)
     closed     - locked (final)
   Only an explicit owner reopen clears `locked`. Existing rows migrate with
   locked = 0, so no customer is locked retroactively by this release.
   ============================================================ */
import { json } from '../lib/http.js';

export const PROJECT_STATUSES = ['active', 'planning', 'on-hold', 'completed', 'blocked', 'closed'];

// A status in this list locks edits once the project is saved into it.
export const LOCKED_PROJECT_STATUSES = ['on-hold', 'completed', 'blocked', 'closed'];

export const PROJECT_STATUS_LABELS = {
  active: 'Active',
  planning: 'Planning',
  'on-hold': 'On hold',
  completed: 'Completed',
  blocked: 'Blocked',
  closed: 'Closed'
};

export function normaliseProjectStatus(v, fallback = 'active') {
  const s = String(v || '')
    .trim()
    .toLowerCase();
  return PROJECT_STATUSES.indexOf(s) > -1 ? s : fallback;
}

export function isLockedStatus(v) {
  return LOCKED_PROJECT_STATUSES.indexOf(normaliseProjectStatus(v, '')) > -1;
}

export function statusLabel(v) {
  return PROJECT_STATUS_LABELS[normaliseProjectStatus(v, 'active')] || 'Active';
}

export function lifecycleFromRow(row) {
  const status = normaliseProjectStatus(row && row.status, 'active');
  // `locked` is the persisted server truth. Before migration 0046 the column
  // does not exist and readLifecycle() reports locked:false - never infer a
  // lock from the status alone, or existing customers would be locked
  // retroactively.
  const locked = !!(row && (row.locked === 1 || row.locked === true || row.locked === '1'));
  return {
    status: status,
    locked: locked,
    lockedAt: (row && row.locked_at) || null,
    lifecycleRev: Number((row && row.lifecycle_rev) || 0) || 0
  };
}

// Reads the persisted lifecycle. Tolerates an unapplied migration 0046 (the
// SELECT of the new columns fails with "no such column") by reporting the
// project as unlocked, which matches the pre-release behaviour.
export async function readLifecycle(env, projectId) {
  try {
    const row = await env.DB.prepare(
      'SELECT status, locked, locked_at, lifecycle_rev FROM cloud_projects WHERE project_id = ?'
    )
      .bind(projectId)
      .first();
    if (!row) {
      return null;
    }
    return lifecycleFromRow(row);
  } catch (e) {
    if (!/no such column: (?:locked|locked_at|lifecycle_rev)\b/i.test(String(e))) {
      throw e;
    }
    const row = await env.DB.prepare('SELECT status FROM cloud_projects WHERE project_id = ?')
      .bind(projectId)
      .first();
    if (!row) {
      return null;
    }
    return {
      status: normaliseProjectStatus(row.status, 'active'),
      locked: false,
      lockedAt: null,
      lifecycleRev: 0
    };
  }
}

export function projectLockedResponse(lifecycle) {
  const status = normaliseProjectStatus(lifecycle && lifecycle.status, 'active');
  const label = statusLabel(status);
  return json(
    {
      ok: false,
      error: 'project_locked',
      code: 'project_locked',
      locked: true,
      status: status,
      lockedAt: (lifecycle && lifecycle.lockedAt) || null,
      message:
        'This project is locked (' +
        label +
        '). Nobody can edit it until the owner reopens it from the project status menu.'
    },
    423
  );
}

// Returns a locked Response when the project is locked, else null.
// Call this after authentication so a stranger still gets the auth refusal.
export async function guardProjectUnlocked(env, projectId) {
  const lc = await readLifecycle(env, projectId);
  if (lc && lc.locked) {
    return projectLockedResponse(lc);
  }
  return null;
}

export async function recordLifecycleEvent(env, projectId, ev) {
  try {
    await env.DB.prepare(
      'INSERT INTO cloud_project_lifecycle (project_id, action, actor_type, actor_label, from_status, to_status, at) VALUES (?,?,?,?,?,?,?)'
    )
      .bind(
        projectId,
        ev.action || 'status_changed',
        ev.actorType || 'owner',
        ev.actorLabel || 'Owner',
        ev.fromStatus || null,
        ev.toStatus || null,
        ev.at || new Date().toISOString()
      )
      .run();
  } catch (e) {
    /* audit is additive - never fail the lifecycle change on it */
  }
}
