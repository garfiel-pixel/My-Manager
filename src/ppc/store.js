/* ============================================================
   PPC TOOL STORE - D1 access only
   ------------------------------------------------------------
   No HTTP, no validation. Every function takes env and plain
   values and returns plain objects. The API layer (src/ppc/api.js)
   owns the contract.
   ============================================================ */

import { CONTENT_VERSION, VERIFIED_ON } from './content.js';

const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford, no I L O U

function rowToApplicant(row) {
  if (!row) {
    return null;
  }
  let holdings = {};
  let holdingsMeta = {};
  let state = {};
  try {
    holdings = JSON.parse(row.holdings || '{}');
  } catch (e) {
    holdings = {};
  }
  try {
    holdingsMeta = JSON.parse(row.holdings_meta || '{}');
  } catch (e) {
    holdingsMeta = {};
  }
  try {
    state = JSON.parse(row.state || '{}');
  } catch (e) {
    state = {};
  }
  return {
    id: row.id,
    shortCode: row.short_code,
    displayName: row.display_name,
    track: row.track,
    grade: row.grade || null,
    startup: row.startup === 1 || row.startup === true,
    holdings: holdings,
    holdingsMeta: holdingsMeta,
    state: state,
    contactEmail: row.contact_email || '',
    contactPhone: row.contact_phone || '',
    accountId: row.account_id || null,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function newShortCode() {
  const bytes = new Uint8Array(7);
  crypto.getRandomValues(bytes);
  let out = 'PPC-';
  for (let i = 0; i < 7; i += 1) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    if (i === 3) {
      out += '-';
    }
  }
  return out;
}

export function newSecret() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map(function (b) {
      return b.toString(16).padStart(2, '0');
    })
    .join('');
}

export async function hashSecret(secret) {
  const data = new TextEncoder().encode(String(secret));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map(function (b) {
      return b.toString(16).padStart(2, '0');
    })
    .join('');
}

export async function readContentMeta(env) {
  try {
    const row = await env.DB.prepare(
      'SELECT version, verified_on FROM ppc_content_versions ORDER BY published_at DESC LIMIT 1'
    ).first();
    if (row && row.version) {
      return { version: row.version, verifiedOn: row.verified_on || VERIFIED_ON };
    }
  } catch (e) {
    /* A missing table during a first deploy must not blank the page. */
  }
  return { version: CONTENT_VERSION, verifiedOn: VERIFIED_ON };
}

export async function listContentVersions(env) {
  const res = await env.DB.prepare(
    'SELECT version, published_at, verified_on, published_by, notes FROM ppc_content_versions ORDER BY published_at DESC LIMIT 50'
  ).all();
  return (res.results || []).map(function (r) {
    return {
      version: r.version,
      publishedAt: r.published_at,
      verifiedOn: r.verified_on,
      publishedBy: r.published_by,
      notes: r.notes || ''
    };
  });
}

export async function upsertContentVersion(env, version, verifiedOn, notes, by) {
  const now = new Date().toISOString();
  await env.DB.prepare(
    'INSERT INTO ppc_content_versions (version, published_at, verified_on, published_by, notes) VALUES (?, ?, ?, ?, ?) ' +
      'ON CONFLICT(version) DO UPDATE SET published_at = excluded.published_at, verified_on = excluded.verified_on, published_by = excluded.published_by, notes = excluded.notes'
  )
    .bind(version, now, verifiedOn, by || 'operator', notes || '')
    .run();
  return { version: version, verifiedOn: verifiedOn, publishedAt: now };
}

export async function createApplicant(env, data) {
  const now = new Date().toISOString();
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = newShortCode();
    try {
      await env.DB.prepare(
        'INSERT INTO ppc_applicants (id, short_code, display_name, track, grade, startup, holdings, holdings_meta, state, contact_email, contact_phone, status, secret_hash, created_at, updated_at) ' +
          'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
        .bind(
          data.id,
          code,
          data.displayName,
          data.track,
          data.grade,
          data.startup ? 1 : 0,
          JSON.stringify(data.holdings || {}),
          JSON.stringify(data.holdingsMeta || {}),
          JSON.stringify(data.state || {}),
          data.contactEmail || null,
          data.contactPhone || null,
          'active',
          data.secretHash,
          now,
          now
        )
        .run();
      return { id: data.id, shortCode: code, createdAt: now, updatedAt: now };
    } catch (e) {
      const msg = String((e && e.message) || '');
      if (msg.indexOf('UNIQUE') === -1 || attempt === 7) {
        throw e;
      }
    }
  }
  throw new Error('could not allocate a short code');
}

export async function getApplicant(env, id) {
  const row = await env.DB.prepare('SELECT * FROM ppc_applicants WHERE id = ?').bind(id).first();
  return rowToApplicant(row);
}

/* The bearer secret is never part of the applicant object the API returns.
   This is the one read that exposes the stored hash, for comparison only. */
export async function getSecretHash(env, id) {
  const row = await env.DB.prepare('SELECT secret_hash FROM ppc_applicants WHERE id = ?')
    .bind(id)
    .first();
  return row ? row.secret_hash : null;
}

export async function updateApplicant(env, id, data) {
  const now = new Date().toISOString();
  await env.DB.prepare(
    'UPDATE ppc_applicants SET display_name = ?, track = ?, grade = ?, startup = ?, holdings = ?, holdings_meta = ?, state = ?, contact_email = ?, contact_phone = ?, updated_at = ? WHERE id = ?'
  )
    .bind(
      data.displayName,
      data.track,
      data.grade,
      data.startup ? 1 : 0,
      JSON.stringify(data.holdings || {}),
      JSON.stringify(data.holdingsMeta || {}),
      JSON.stringify(data.state || {}),
      data.contactEmail || null,
      data.contactPhone || null,
      now,
      id
    )
    .run();
  return now;
}

export async function setApplicantStatus(env, id, status) {
  const now = new Date().toISOString();
  await env.DB.prepare('UPDATE ppc_applicants SET status = ?, updated_at = ? WHERE id = ?')
    .bind(status, now, id)
    .run();
  return now;
}

export async function listApplicants(env, limit) {
  const res = await env.DB.prepare(
    'SELECT * FROM ppc_applicants WHERE status != ? ORDER BY updated_at DESC LIMIT ?'
  )
    .bind('archived', limit || 500)
    .all();
  return (res.results || []).map(rowToApplicant);
}

export async function addEvent(env, applicantId, type, actor, phaseId, itemId, detail) {
  const now = new Date().toISOString();
  const res = await env.DB.prepare(
    'INSERT INTO ppc_events (applicant_id, type, phase_id, item_id, actor, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  )
    .bind(
      applicantId,
      type,
      phaseId || null,
      itemId || null,
      actor,
      detail ? JSON.stringify(detail) : null,
      now
    )
    .run();
  return {
    id: (res.meta && res.meta.last_row_id) || 0,
    applicantId: applicantId,
    type: type,
    actor: actor,
    phaseId: phaseId || null,
    itemId: itemId || null,
    detail: detail || null,
    createdAt: now
  };
}

export async function listEvents(env, applicantId, limit, sinceId) {
  const cap = limit || 200;
  const res = sinceId
    ? await env.DB.prepare(
        'SELECT * FROM ppc_events WHERE applicant_id = ? AND id > ? ORDER BY id ASC LIMIT ?'
      )
        .bind(applicantId, sinceId, cap)
        .all()
    : await env.DB.prepare(
        'SELECT * FROM ppc_events WHERE applicant_id = ? ORDER BY id DESC LIMIT ?'
      )
        .bind(applicantId, cap)
        .all();
  const rows = (res.results || []).slice();
  if (!sinceId) {
    rows.reverse();
  }
  return rows.map(function (r) {
    let detail = null;
    try {
      detail = r.detail ? JSON.parse(r.detail) : null;
    } catch (e) {
      detail = null;
    }
    return {
      id: r.id,
      applicantId: r.applicant_id,
      type: r.type,
      phaseId: r.phase_id,
      itemId: r.item_id,
      actor: r.actor,
      detail: detail,
      createdAt: r.created_at
    };
  });
}

export async function addHelpRequest(env, data) {
  const now = new Date().toISOString();
  const res = await env.DB.prepare(
    'INSERT INTO ppc_help_requests (applicant_id, phase_id, message, contact, status, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  )
    .bind(data.applicantId, data.phaseId || null, data.message, data.contact || null, 'open', now)
    .run();
  return { id: (res.meta && res.meta.last_row_id) || 0, createdAt: now };
}

export async function countOpenHelp(env, applicantId, sinceIso) {
  const row = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM ppc_help_requests WHERE applicant_id = ? AND status = 'open' AND created_at >= ?"
  )
    .bind(applicantId, sinceIso)
    .first();
  return (row && row.n) || 0;
}

export async function listHelp(env, applicantId) {
  const res = await env.DB.prepare(
    'SELECT * FROM ppc_help_requests WHERE applicant_id = ? ORDER BY created_at DESC LIMIT 50'
  )
    .bind(applicantId)
    .all();
  return (res.results || []).map(function (r) {
    return {
      id: r.id,
      applicantId: r.applicant_id,
      phaseId: r.phase_id,
      message: r.message,
      contact: r.contact || '',
      status: r.status,
      createdAt: r.created_at,
      contactedAt: r.contacted_at || null,
      resolvedAt: r.resolved_at || null
    };
  });
}

export async function updateHelpStatus(env, id, status) {
  const now = new Date().toISOString();
  const field = status === 'resolved' ? 'resolved_at' : 'contacted_at';
  await env.DB.prepare('UPDATE ppc_help_requests SET status = ?, ' + field + ' = ? WHERE id = ?')
    .bind(status, now, id)
    .run();
  return now;
}

export async function addNote(env, data) {
  const now = new Date().toISOString();
  const res = await env.DB.prepare(
    'INSERT INTO ppc_operator_notes (applicant_id, phase_id, body, author, created_at) VALUES (?, ?, ?, ?, ?)'
  )
    .bind(data.applicantId, data.phaseId || null, data.body, data.author, now)
    .run();
  return {
    id: (res.meta && res.meta.last_row_id) || 0,
    applicantId: data.applicantId,
    phaseId: data.phaseId || null,
    body: data.body,
    author: data.author,
    createdAt: now
  };
}

export async function listNotes(env, applicantId) {
  const res = await env.DB.prepare(
    'SELECT * FROM ppc_operator_notes WHERE applicant_id = ? ORDER BY created_at DESC LIMIT 100'
  )
    .bind(applicantId)
    .all();
  return (res.results || []).map(function (r) {
    return {
      id: r.id,
      applicantId: r.applicant_id,
      phaseId: r.phase_id,
      body: r.body,
      author: r.author,
      createdAt: r.created_at
    };
  });
}

/* Retention: archived applicants are deleted 24 months after archive.
   The related rows go with them. Runs from the daily scheduled handler. */
export async function purgeArchivedApplicants(env) {
  const cutoff = new Date(Date.now() - 24 * 30 * 24 * 60 * 60 * 1000).toISOString();
  const rows = await env.DB.prepare(
    "SELECT id FROM ppc_applicants WHERE status = 'archived' AND updated_at < ? LIMIT 200"
  )
    .bind(cutoff)
    .all();
  const ids = (rows.results || []).map(function (r) {
    return r.id;
  });
  if (!ids.length) {
    return { deleted: 0 };
  }
  const statements = [];
  ids.forEach(function (id) {
    statements.push(env.DB.prepare('DELETE FROM ppc_events WHERE applicant_id = ?').bind(id));
    statements.push(
      env.DB.prepare('DELETE FROM ppc_help_requests WHERE applicant_id = ?').bind(id)
    );
    statements.push(
      env.DB.prepare('DELETE FROM ppc_operator_notes WHERE applicant_id = ?').bind(id)
    );
    statements.push(env.DB.prepare('DELETE FROM ppc_applicants WHERE id = ?').bind(id));
  });
  await env.DB.batch(statements);
  return { deleted: ids.length };
}
