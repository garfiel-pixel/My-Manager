/* ============================================================
   CENTRAL CLIENT-ERROR LOGBOOK (owner 2026-11-30)
   ------------------------------------------------------------
   The browser relay (js/mmgr-error-relay.js) posts faults here from
   every served page. This module is the whole server surface:

     POST /api/errors/report   public ingest (same-origin + rate limited)
     POST /api/errors/resolve  public success signal, device-scoped close
     GET  /api/errors/list     owner session only
     POST /api/errors/close    owner session only (close / reopen)

   Nothing identifying a person or a project is accepted. The relay sends
   only a sanitised path, an action label, a redacted message, an opaque
   device token and the app version. Messages are redacted AGAIN here with
   the same helper the Worker's structured logs use, and the path/action
   fields are allowlist-cleaned before they reach D1.

   Dedupe is by SHA-256(page + action + msg): a repeat bumps `occurrences`
   and `last_seen` rather than inserting another row. A closed row that
   happens again reopens itself, so "fixed" never hides a regression.
   ============================================================ */
import { json, readJsonBody, readSession, provenEmail, fingerprintOf } from './lib/http.js';
import { redactSensitive, structuredLog } from './lib/observe.js';
import { ADMIN_OWNER_EMAIL } from './auth/admin-otp.js';

const MAX_BODY = 4096;
const MAX_MSG = 500;
const MAX_PAGE = 200;
const MAX_ACTION = 80;
const MAX_DEVICE = 80;
const MAX_VERSION = 40;
const MAX_LIMIT = 500;
const DEFAULT_LIMIT = 120;
export const RETENTION_DAYS = 90;
export const MAX_ROWS = 5000;

// The relay classifies what went wrong; an unrecognised value is stored as
// 'exception' rather than rejected, because losing the fault is worse than
// losing its label. 'ok' is NOT a kind here - it is the resolve signal, which
// the dedicated route pins server-side.
const KINDS = ['exception', 'rejection', 'resource', 'csp', 'api', 'network', 'console', 'handled'];
const DEFAULT_KIND = 'exception';

function cleanKind(raw) {
  const k = String(raw === undefined || raw === null ? '' : raw)
    .trim()
    .toLowerCase();
  return KINDS.indexOf(k) > -1 ? k : DEFAULT_KIND;
}

// A non-owner gets the SAME 404 the private page gate gives, so the endpoint
// cannot be used to confirm that the logbook exists.
function notFound() {
  return json({ ok: false, error: 'not found' }, 404);
}

export async function isOwnerSession(request, env) {
  try {
    const session = await readSession(request, env);
    if (!session) {
      return false;
    }
    const email = await provenEmail(session, env);
    return !!email && email === ADMIN_OWNER_EMAIL;
  } catch (e) {
    return false;
  }
}

function cleanText(raw, max, pattern) {
  let s = String(raw === undefined || raw === null ? '' : raw).slice(0, max);
  if (pattern) {
    s = s.replace(pattern, '_');
  }
  return s.trim();
}

function cleanPage(raw) {
  let s = String(raw || '')
    .split(/[?#]/)[0]
    .slice(0, MAX_PAGE);
  // Invitation tokens live in the path; never persist one in the logbook.
  s = s.replace(/^\/team\/accept\/[A-Za-z0-9_-]+/, '/team/accept');
  // An email in a URL is an identifier, not a page name.
  s = s.replace(/[\w.+-]+@[\w.-]+\.\w+/g, '<email>');
  return s || '/';
}

function cleanAction(raw) {
  return cleanText(raw, MAX_ACTION, /[^A-Za-z0-9._:/ -]/g) || 'app';
}

function cleanDevice(raw) {
  return cleanText(raw, MAX_DEVICE, /[^A-Za-z0-9_-]/g).slice(0, MAX_DEVICE);
}

function cleanVersion(raw) {
  return cleanText(raw, MAX_VERSION, /[^A-Za-z0-9._-]/g).slice(0, MAX_VERSION);
}

function cleanMsg(raw) {
  const safe = redactSensitive(
    String(raw === undefined || raw === null ? 'unknown error' : raw).slice(0, MAX_MSG)
  );
  return String(safe).slice(0, MAX_MSG) || 'unknown error';
}

async function readBody(request) {
  const read = await readJsonBody(request, MAX_BODY);
  if (read.tooLarge || read.bad || !read.body || typeof read.body !== 'object') {
    return null;
  }
  return read.body;
}

/* Public ingest. `kind` is 'error' (default) or 'ok'. An 'ok' carries no
   message at all: it only closes open rows for the same device + action. */
export async function handleErrorReport(request, env, forceKind) {
  const body = await readBody(request);
  if (!body) {
    return json({ ok: true, skipped: true }, 200);
  }
  const now = new Date().toISOString();
  const action = cleanAction(body.action);
  const device = cleanDevice(body.device);

  // The dedicated /resolve route pins the signal server-side, so a caller
  // cannot turn a success signal into a logbook write (or the reverse).
  const signal = forceKind || body.kind || 'error';
  if (signal === 'ok') {
    if (!device) {
      return json({ ok: true, closed: 0 }, 200);
    }
    try {
      const res = await env.DB.prepare(
        "UPDATE client_errors SET status = 'closed', closed_ts = ?, closed_by = 'auto' WHERE status = 'open' AND device = ? AND action = ?"
      )
        .bind(now, device, action)
        .run();
      const closed = (res && res.meta && res.meta.changes) || 0;
      if (closed) {
        structuredLog(env, 'info', 'client-error-auto-closed', { action: action, count: closed });
      }
      return json({ ok: true, closed: closed }, 200);
    } catch (e) {
      structuredLog(env, 'warn', 'client-error-resolve-failed', { action: action });
      return json({ ok: true, closed: 0 }, 200);
    }
  }

  const page = cleanPage(body.page);
  const msg = cleanMsg(body.msg);
  const version = cleanVersion(body.version);
  const kind = cleanKind(body.kind);
  const fingerprint = await fingerprintOf(page + '\n' + action + '\n' + msg);

  try {
    const existing = await env.DB.prepare(
      'SELECT id FROM client_errors WHERE fingerprint = ? ORDER BY last_seen DESC LIMIT 1'
    )
      .bind(fingerprint)
      .first();

    if (existing) {
      // A recurrence reopens a closed row: a fix that regressed is open again.
      // The kind follows the LATEST report, so a fault that later surfaces as
      // a handled refusal (or the reverse) is labelled the way it is seen now.
      await env.DB.prepare(
        "UPDATE client_errors SET occurrences = occurrences + 1, last_seen = ?, kind = ?, status = 'open', closed_ts = NULL, closed_by = NULL WHERE id = ?"
      )
        .bind(now, kind, existing.id)
        .run();
      return json({ ok: true, id: existing.id, deduped: true }, 200);
    }

    const id = crypto.randomUUID();
    await env.DB.prepare(
      'INSERT INTO client_errors (id, ts, last_seen, page, action, msg, fingerprint, occurrences, status, closed_ts, closed_by, device, version, kind) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
    )
      .bind(
        id,
        now,
        now,
        page,
        action,
        msg,
        fingerprint,
        1,
        'open',
        null,
        null,
        device || null,
        version || null,
        kind
      )
      .run();
    structuredLog(env, 'warn', 'client-error-recorded', {
      page: page,
      action: action,
      kind: kind,
      fingerprint: fingerprint.slice(0, 12)
    });
    return json({ ok: true, id: id, deduped: false }, 200);
  } catch (e) {
    // The logbook is diagnostic infrastructure: it must never break the page
    // that called it. A malformed or not-yet-migrated D1 simply skips the write.
    structuredLog(env, 'warn', 'client-error-write-failed', {
      page: page,
      action: action
    });
    return json({ ok: true, skipped: true }, 200);
  }
}

/* Owner-only audit list. All filters are bound parameters; no caller string
   is ever concatenated into SQL. */
export async function handleErrorsList(request, env, url) {
  if (!(await isOwnerSession(request, env))) {
    return notFound();
  }
  const status = String((url && url.searchParams.get('status')) || 'open').toLowerCase();
  const wanted = status === 'closed' || status === 'all' ? status : 'open';
  const pageFilter = cleanText((url && url.searchParams.get('page')) || '', MAX_PAGE);
  const kindFilter = String((url && url.searchParams.get('kind')) || '').toLowerCase();
  const q = cleanText((url && url.searchParams.get('q')) || '', 120);
  let limit = Number((url && url.searchParams.get('limit')) || DEFAULT_LIMIT);
  if (!Number.isFinite(limit) || limit < 1) {
    limit = DEFAULT_LIMIT;
  }
  limit = Math.min(MAX_LIMIT, Math.floor(limit));

  const where = [];
  const args = [];
  if (wanted !== 'all') {
    where.push('status = ?');
    args.push(wanted);
  }
  if (pageFilter) {
    where.push('page = ?');
    args.push(pageFilter);
  }
  // An unknown kind is ignored rather than silently returning nothing.
  if (KINDS.indexOf(kindFilter) > -1) {
    where.push('kind = ?');
    args.push(kindFilter);
  }
  if (q) {
    where.push('(msg LIKE ? OR action LIKE ? OR page LIKE ? OR kind LIKE ?)');
    const like = '%' + q + '%';
    args.push(like, like, like, like);
  }
  const clause = where.length ? 'WHERE ' + where.join(' AND ') : '';

  try {
    const res = await env.DB.prepare(
      'SELECT id, ts, last_seen, page, action, msg, occurrences, status, closed_ts, closed_by, version, kind FROM client_errors ' +
        clause +
        ' ORDER BY last_seen DESC LIMIT ?'
    )
      .bind(...args, limit)
      .all();
    const countsRes = await env.DB.prepare(
      'SELECT status, COUNT(*) AS n FROM client_errors GROUP BY status'
    ).all();
    const counts = { open: 0, closed: 0 };
    (countsRes.results || []).forEach(function (r) {
      if (r.status === 'open' || r.status === 'closed') {
        counts[r.status] = Number(r.n) || 0;
      }
    });
    return json({ ok: true, rows: res.results || [], counts: counts, filter: wanted }, 200);
  } catch (e) {
    structuredLog(env, 'warn', 'client-error-list-failed');
    return json({ ok: false, error: 'logbook unavailable' }, 500);
  }
}

/* Owner manual close / reopen. `status` must be exactly 'closed' or 'open';
   anything else is refused instead of being interpreted as truthy. */
export async function handleErrorsClose(request, env) {
  if (!(await isOwnerSession(request, env))) {
    return notFound();
  }
  const body = await readBody(request);
  if (!body) {
    return json({ ok: false, error: 'invalid request' }, 400);
  }
  const id = cleanText(body.id, 64, /[^A-Za-z0-9-]/g);
  const status = String(body.status || '').toLowerCase();
  if (!id || (status !== 'closed' && status !== 'open')) {
    return json({ ok: false, error: 'invalid request' }, 400);
  }
  try {
    const res =
      status === 'closed'
        ? await env.DB.prepare(
            "UPDATE client_errors SET status = 'closed', closed_ts = ?, closed_by = 'owner' WHERE id = ?"
          )
            .bind(new Date().toISOString(), id)
            .run()
        : await env.DB.prepare(
            "UPDATE client_errors SET status = 'open', closed_ts = NULL, closed_by = NULL WHERE id = ?"
          )
            .bind(id)
            .run();
    return json({ ok: true, changed: (res && res.meta && res.meta.changes) || 0 }, 200);
  } catch (e) {
    structuredLog(env, 'warn', 'client-error-close-failed', { id: id });
    return json({ ok: false, error: 'logbook unavailable' }, 500);
  }
}

/* Daily retention: closed rows older than 90 days go first, then the newest
   5000 rows are kept if the table has grown past its ceiling. */
export async function pruneErrors(env) {
  let deleted = 0;
  try {
    const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const old = await env.DB.prepare(
      "DELETE FROM client_errors WHERE status = 'closed' AND closed_ts IS NOT NULL AND closed_ts < ?"
    )
      .bind(cutoff)
      .run();
    deleted += (old && old.meta && old.meta.changes) || 0;
    const over = await env.DB.prepare(
      'DELETE FROM client_errors WHERE id IN (SELECT id FROM client_errors ORDER BY last_seen DESC LIMIT -1 OFFSET ?)'
    )
      .bind(MAX_ROWS)
      .run();
    deleted += (over && over.meta && over.meta.changes) || 0;
  } catch (e) {
    structuredLog(env, 'warn', 'client-error-prune-failed');
  }
  return { deleted: deleted };
}
