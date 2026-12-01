/* ============================================================
   PPC TOOL API
   ------------------------------------------------------------
   Public surface (same-origin, rate limited in src/router.js):
     GET  /api/ppc/content       full content payload
     GET  /api/ppc/meta          content version + verification date
     POST /api/ppc/applicants    create or update an applicant plan
     GET  /api/ppc/self/:id      own plan + operator corrections
     POST /api/ppc/help          help request from inside a phase
     POST /api/ppc/self/:id/archive  reset and archive the plan

   Operator surface (owner session, everything else gets 404):
     GET  /api/ppc/operator/applicants
     GET  /api/ppc/operator/applicants/:id
     POST /api/ppc/operator/applicants/:id/note
     POST /api/ppc/operator/applicants/:id/item
     POST /api/ppc/operator/applicants/:id/status
     POST /api/ppc/operator/applicants/:id/grade
     GET  /api/ppc/operator/content
     POST /api/ppc/operator/content

   The applicant secret is generated here, returned once, and stored
   only as a SHA-256 hash. It is the only way to read or change a plan
   without the owner session.
   ============================================================ */

import { json, readJsonBody } from '../lib/http.js';
import { isOwnerSession } from '../errors.js';
import {
  contentPayload,
  resolvePhases,
  phaseProgress,
  phaseDone,
  HOLDINGS,
  TRACKS,
  GRADES,
  GRADE_ORDER
} from './content.js';
import {
  readContentMeta,
  listContentVersions,
  upsertContentVersion,
  createApplicant,
  getApplicant,
  updateApplicant,
  setApplicantStatus,
  listApplicants,
  addEvent,
  listEvents,
  addHelpRequest,
  countOpenHelp,
  listHelp,
  updateHelpStatus,
  addNote,
  listNotes,
  hashSecret,
  getSecretHash
} from './store.js';

const MAX_NAME = 120;
const MAX_MESSAGE = 500;
const MAX_CONTACT = 160;
const MAX_NOTE = 2000;
const MAX_REASON = 500;
const MAX_STATE = 65536;
const MAX_SECRET = 200;

/* Every item id that may appear in saved state. Built once. */
const ALLOWED_ITEMS = (function () {
  const set = {};
  const payload = contentPayload();
  Object.keys(payload.tracks).forEach(function (id) {
    const t = payload.tracks[id];
    const lists = t.variants
      ? Object.keys(t.variants).map(function (g) {
          return t.variants[g];
        })
      : [t.phases];
    lists.forEach(function (phases) {
      (phases || []).forEach(function (phase) {
        (phase.items || []).forEach(function (item) {
          set[item.id] = true;
        });
      });
    });
  });
  return set;
})();

const HOLDING_KEYS = HOLDINGS.map(function (h) {
  return h.key;
});

function bad(message, status) {
  return json({ ok: false, error: message }, status || 400);
}

function notFound() {
  return json({ ok: false, error: 'not found' }, 404);
}

function cleanText(raw, max) {
  return String(raw === undefined || raw === null ? '' : raw)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function cleanMultiline(raw, max) {
  return String(raw === undefined || raw === null ? '' : raw)
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, max);
}

function cleanTrack(raw) {
  const id = String(raw || '').toUpperCase();
  return TRACKS[id] ? id : null;
}

function cleanGrade(track, raw) {
  if (track !== 'D') {
    return null;
  }
  const g = String(raw || '');
  return GRADE_ORDER.indexOf(g) > -1 ? g : null;
}

function cleanHoldings(raw) {
  const out = {};
  const src = raw && typeof raw === 'object' ? raw : {};
  HOLDING_KEYS.forEach(function (key) {
    out[key] = !!src[key];
  });
  return out;
}

function cleanHoldingsMeta(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  if (typeof src.tccExpiry === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(src.tccExpiry)) {
    out.tccExpiry = src.tccExpiry;
  }
  return out;
}

function cleanState(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const checked = {};
  const overrides = {};
  const source = src.checked && typeof src.checked === 'object' ? src.checked : {};
  Object.keys(source).forEach(function (id) {
    if (ALLOWED_ITEMS[id] && source[id]) {
      checked[id] = true;
    }
  });
  const srcOverrides = src.overrides && typeof src.overrides === 'object' ? src.overrides : {};
  Object.keys(srcOverrides).forEach(function (id) {
    if (ALLOWED_ITEMS[id] && srcOverrides[id]) {
      overrides[id] = true;
    }
  });
  return {
    checked: checked,
    overrides: overrides,
    openPhase: typeof src.openPhase === 'string' ? src.openPhase.slice(0, 40) : null,
    startedAt: typeof src.startedAt === 'string' ? src.startedAt.slice(0, 40) : null,
    contentVersion: typeof src.contentVersion === 'string' ? src.contentVersion.slice(0, 40) : null,
    lastEventId: Number(src.lastEventId) > 0 ? Math.floor(Number(src.lastEventId)) : 0
  };
}

async function readBody(request, max) {
  const read = await readJsonBody(request, max);
  if (read.tooLarge || read.bad || !read.body || typeof read.body !== 'object') {
    return null;
  }
  return read.body;
}

function secretFrom(request, body) {
  const header = request.headers.get('X-PPC-Secret');
  const value = header || (body && body.secret) || '';
  const s = String(value).trim();
  return s && s.length <= MAX_SECRET ? s : '';
}

async function verifyApplicant(env, id, secret) {
  if (!id || !secret) {
    return null;
  }
  const applicant = await getApplicant(env, id);
  if (!applicant) {
    return null;
  }
  const stored = await getSecretHash(env, id);
  const hash = await hashSecret(secret);
  if (!stored || hash !== stored) {
    return null;
  }
  return applicant;
}

/* Newly completed phases become timeline rows. The diff is done against the
   stored state so a repeated save does not duplicate events. */
async function logPhaseCompletions(env, applicant, beforeState, afterState) {
  const phases = resolvePhases(applicant.track, applicant.grade, applicant.startup);
  const fresh = phases.filter(function (phase) {
    return phaseDone(phase, afterState) && !phaseDone(phase, beforeState);
  });
  for (const phase of fresh) {
    await addEvent(env, applicant.id, 'phase_completed', 'applicant', phase.id, null, {
      title: phase.title
    });
  }
}

export async function handlePpcContent(_request, _env) {
  return json({ ok: true, content: contentPayload() }, 200);
}

export async function handlePpcMeta(request, env) {
  const meta = await readContentMeta(env);
  return json({ ok: true, version: meta.version, verifiedOn: meta.verifiedOn }, 200);
}

export async function handlePpcSave(request, env) {
  const body = await readBody(request, MAX_STATE);
  if (!body) {
    return bad('The plan could not be read.');
  }
  const displayName = cleanText(body.name, MAX_NAME);
  if (displayName.length < 2) {
    return bad('Enter your name or business name.');
  }
  const track = cleanTrack(body.track);
  if (!track) {
    return bad('Choose what you need first.');
  }
  const grade = cleanGrade(track, body.grade);
  if (track === 'D' && !grade) {
    return bad('Choose a Works grade.');
  }
  const startup = body.startup !== false;
  const holdings = cleanHoldings(body.holdings);
  const holdingsMeta = cleanHoldingsMeta(body.holdingsMeta);
  const state = cleanState(body.state);
  const secret = secretFrom(request, body);
  const existingId = cleanText(body.id, 64);

  if (existingId) {
    const applicant = await verifyApplicant(env, existingId, secret);
    if (!applicant) {
      return bad('That plan could not be found on this device. Start again.', 404);
    }
    const beforeState = applicant.state || {};
    const updatedAt = await updateApplicant(env, existingId, {
      displayName: displayName,
      track: track,
      grade: grade,
      startup: startup,
      holdings: holdings,
      holdingsMeta: holdingsMeta,
      state: state
    });
    await logPhaseCompletions(
      env,
      { id: applicant.id, track: track, grade: grade, startup: startup },
      beforeState,
      state
    );
    return json(
      {
        ok: true,
        id: applicant.id,
        shortCode: applicant.shortCode,
        updatedAt: updatedAt
      },
      200
    );
  }

  if (!secret) {
    return bad('A new plan needs a device secret.');
  }
  const id = crypto.randomUUID();
  const secretHash = await hashSecret(secret);
  const created = await createApplicant(env, {
    id: id,
    displayName: displayName,
    track: track,
    grade: grade,
    startup: startup,
    holdings: holdings,
    holdingsMeta: holdingsMeta,
    state: state,
    secretHash: secretHash
  });
  await addEvent(env, id, 'intake', 'applicant', null, null, {
    track: track,
    grade: grade,
    startup: startup
  });
  await logPhaseCompletions(
    env,
    { id: id, track: track, grade: grade, startup: startup },
    {},
    state
  );
  return json(
    {
      ok: true,
      id: id,
      shortCode: created.shortCode,
      updatedAt: created.updatedAt
    },
    201
  );
}

export async function handlePpcSelf(request, env, url, id) {
  const secret = secretFrom(request, null);
  const applicant = await verifyApplicant(env, id, secret);
  if (!applicant) {
    return notFound();
  }
  const since = Math.max(0, Number(url.searchParams.get('since')) || 0);
  const events = await listEvents(env, id, 50, since);
  const corrections = events
    .filter(function (e) {
      return (
        e.actor === 'operator' &&
        (e.type === 'item_checked' ||
          e.type === 'item_unchecked' ||
          e.type === 'grade_changed' ||
          e.type === 'track_changed')
      );
    })
    .map(function (e) {
      return {
        id: e.id,
        type: e.type,
        phaseId: e.phaseId,
        itemId: e.itemId,
        detail: e.detail,
        createdAt: e.createdAt
      };
    });
  const lastId = events.length ? events[events.length - 1].id : since;
  return json(
    {
      ok: true,
      id: applicant.id,
      shortCode: applicant.shortCode,
      displayName: applicant.displayName,
      track: applicant.track,
      grade: applicant.grade,
      startup: applicant.startup,
      holdings: applicant.holdings,
      holdingsMeta: applicant.holdingsMeta,
      state: applicant.state,
      updatedAt: applicant.updatedAt,
      corrections: corrections,
      lastEventId: lastId
    },
    200
  );
}

export async function handlePpcArchive(request, env, id) {
  const body = await readBody(request, 4096);
  const secret = secretFrom(request, body);
  const applicant = await verifyApplicant(env, id, secret);
  if (!applicant) {
    return notFound();
  }
  await setApplicantStatus(env, id, 'archived');
  await addEvent(env, id, 'archived', 'applicant', null, null, {
    reason: 'Applicant reset the plan'
  });
  return json({ ok: true }, 200);
}

export async function handlePpcHelp(request, env) {
  const body = await readBody(request, 8192);
  if (!body) {
    return bad('The request could not be read.');
  }
  const id = cleanText(body.id, 64);
  const secret = secretFrom(request, body);
  const applicant = await verifyApplicant(env, id, secret);
  if (!applicant) {
    return notFound();
  }
  // Honeypot plus a timing floor. A real person cannot fill this in under a
  // second; a script that posts immediately is refused without a CAPTCHA.
  if (cleanText(body.trap, 200)) {
    return json({ ok: true, id: 0 }, 200);
  }
  const elapsed = Number(body.elapsedMs);
  if (!Number.isFinite(elapsed) || elapsed < 900) {
    return bad('The form was submitted too quickly. Try again.');
  }
  const message = cleanMultiline(body.message, MAX_MESSAGE);
  if (message.length < 5) {
    return bad('Say what you are stuck on in a sentence or two.');
  }
  const contact = cleanText(body.contact, MAX_CONTACT);
  if (contact.length < 3) {
    return bad('Add a phone number or email so I can reply.');
  }
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const open = await countOpenHelp(env, id, since);
  if (open >= 3) {
    return bad('You already have three open requests today. I will reply to those first.', 429);
  }
  const phaseId = cleanText(body.phaseId, 40) || null;
  const created = await addHelpRequest(env, {
    applicantId: id,
    phaseId: phaseId,
    message: message,
    contact: contact
  });
  await addEvent(env, id, 'help_requested', 'applicant', phaseId, null, {
    message: message.slice(0, 200)
  });
  return json({ ok: true, id: created.id }, 201);
}

async function requireOwner(request, env) {
  const ok = await isOwnerSession(request, env);
  return ok;
}

function progressFor(applicant) {
  const phases = resolvePhases(applicant.track, applicant.grade, applicant.startup);
  const progress = phaseProgress(phases, applicant.state || {});
  const current =
    phases.filter(function (p) {
      return !phaseDone(p, applicant.state || {});
    })[0] || null;
  return {
    phases: phases,
    progress: progress,
    currentPhaseId: current ? current.id : null,
    currentPhaseTitle: current ? current.title : 'All phases complete',
    currentPhaseNumber: current ? current.order : phases.length
  };
}

export async function handlePpcOperatorList(request, env) {
  if (!(await requireOwner(request, env))) {
    return notFound();
  }
  const applicants = await listApplicants(env, 500);
  const helpRes = await env.DB.prepare(
    "SELECT applicant_id, COUNT(*) AS n, MAX(created_at) AS last FROM ppc_help_requests WHERE status = 'open' GROUP BY applicant_id"
  ).all();
  const helpMap = {};
  (helpRes.results || []).forEach(function (r) {
    helpMap[r.applicant_id] = { open: r.n, last: r.last };
  });
  const now = Date.now();
  const rows = applicants.map(function (a) {
    const p = progressFor(a);
    const help = helpMap[a.id] || { open: 0, last: null };
    return {
      id: a.id,
      shortCode: a.shortCode,
      displayName: a.displayName,
      track: a.track,
      grade: a.grade,
      startup: a.startup,
      status: a.status,
      percent: p.progress.percent,
      doneItems: p.progress.done,
      totalItems: p.progress.total,
      phasesDone: p.progress.phasesDone,
      phasesTotal: p.progress.phasesTotal,
      currentPhaseId: p.currentPhaseId,
      currentPhaseTitle: p.currentPhaseTitle,
      currentPhaseNumber: p.currentPhaseNumber,
      helpOpen: help.open,
      lastHelpAt: help.last,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
      stalledDays: Math.floor((now - new Date(a.updatedAt).getTime()) / 86400000)
    };
  });
  rows.sort(function (a, b) {
    if (a.helpOpen !== b.helpOpen) {
      return b.helpOpen - a.helpOpen;
    }
    return String(b.updatedAt).localeCompare(String(a.updatedAt));
  });
  return json({ ok: true, applicants: rows }, 200);
}

export async function handlePpcOperatorDetail(request, env, id) {
  if (!(await requireOwner(request, env))) {
    return notFound();
  }
  const applicant = await getApplicant(env, id);
  if (!applicant) {
    return notFound();
  }
  const p = progressFor(applicant);
  const events = await listEvents(env, id, 200);
  const notes = await listNotes(env, id);
  const help = await listHelp(env, id);
  const phases = p.phases.map(function (phase) {
    return {
      id: phase.id,
      order: phase.order,
      title: phase.title,
      subtitle: phase.subtitle,
      afterNote: phase.afterNote,
      done: phaseDone(phase, applicant.state || {}),
      items: phase.items.map(function (item) {
        const checked = !!(applicant.state.checked || {})[item.id];
        return {
          id: item.id,
          title: item.title,
          description: item.description,
          tags: item.tags,
          requirement: item.requirement,
          satisfiedBy: item.satisfiedBy,
          autoSatisfied: !!(checked && item.satisfiedBy && applicant.holdings[item.satisfiedBy]),
          checked: checked
        };
      })
    };
  });
  return json(
    {
      ok: true,
      applicant: {
        id: applicant.id,
        shortCode: applicant.shortCode,
        displayName: applicant.displayName,
        track: applicant.track,
        grade: applicant.grade,
        startup: applicant.startup,
        holdings: applicant.holdings,
        holdingsMeta: applicant.holdingsMeta,
        status: applicant.status,
        createdAt: applicant.createdAt,
        updatedAt: applicant.updatedAt,
        contactEmail: applicant.contactEmail,
        contactPhone: applicant.contactPhone
      },
      progress: p.progress,
      currentPhaseId: p.currentPhaseId,
      phases: phases,
      events: events,
      notes: notes,
      help: help
    },
    200
  );
}

export async function handlePpcOperatorNote(request, env, id) {
  if (!(await requireOwner(request, env))) {
    return notFound();
  }
  const applicant = await getApplicant(env, id);
  if (!applicant) {
    return notFound();
  }
  const body = await readBody(request, 8192);
  if (!body) {
    return bad('The note could not be read.');
  }
  const text = cleanMultiline(body.body, MAX_NOTE);
  if (text.length < 2) {
    return bad('Write the note first.');
  }
  const phaseId = cleanText(body.phaseId, 40) || null;
  const note = await addNote(env, {
    applicantId: id,
    phaseId: phaseId,
    body: text,
    author: 'operator'
  });
  await addEvent(env, id, 'operator_note', 'operator', phaseId, null, { noteId: note.id });
  return json({ ok: true, note: note }, 201);
}

export async function handlePpcOperatorItem(request, env, id) {
  if (!(await requireOwner(request, env))) {
    return notFound();
  }
  const applicant = await getApplicant(env, id);
  if (!applicant) {
    return notFound();
  }
  const body = await readBody(request, 8192);
  if (!body) {
    return bad('The change could not be read.');
  }
  const itemId = cleanText(body.itemId, 80);
  if (!ALLOWED_ITEMS[itemId]) {
    return bad('That checklist item does not exist.');
  }
  const reason = cleanText(body.reason, MAX_REASON);
  if (reason.length < 3) {
    return bad('Record why you changed the item.');
  }
  const checked = !!body.checked;
  const state = applicant.state || {};
  state.checked = state.checked || {};
  if (checked) {
    state.checked[itemId] = true;
  } else {
    delete state.checked[itemId];
  }
  const updatedAt = await updateApplicant(env, id, {
    displayName: applicant.displayName,
    track: applicant.track,
    grade: applicant.grade,
    startup: applicant.startup,
    holdings: applicant.holdings,
    holdingsMeta: applicant.holdingsMeta,
    state: state
  });
  const phases = resolvePhases(applicant.track, applicant.grade, applicant.startup);
  let phaseId = null;
  let itemTitle = itemId;
  phases.forEach(function (phase) {
    phase.items.forEach(function (item) {
      if (item.id === itemId) {
        phaseId = phase.id;
        itemTitle = item.title;
      }
    });
  });
  const event = await addEvent(
    env,
    id,
    checked ? 'item_checked' : 'item_unchecked',
    'operator',
    phaseId,
    itemId,
    { reason: reason, itemTitle: itemTitle }
  );
  return json({ ok: true, updatedAt: updatedAt, event: event }, 200);
}

export async function handlePpcOperatorStatus(request, env, id) {
  if (!(await requireOwner(request, env))) {
    return notFound();
  }
  const applicant = await getApplicant(env, id);
  if (!applicant) {
    return notFound();
  }
  const body = await readBody(request, 4096);
  if (!body) {
    return bad('The change could not be read.');
  }
  const status = cleanText(body.status, 20);
  if (['active', 'contacted', 'resolved', 'archived'].indexOf(status) === -1) {
    return bad('Unknown status.');
  }
  const updatedAt = await setApplicantStatus(env, id, status);
  if (status === 'contacted' || status === 'resolved') {
    const help = await listHelp(env, id);
    for (const row of help) {
      if (row.status === 'open') {
        await updateHelpStatus(env, row.id, status === 'resolved' ? 'resolved' : 'contacted');
      }
    }
  }
  await addEvent(env, id, 'status_changed', 'operator', null, null, { status: status });
  return json({ ok: true, updatedAt: updatedAt }, 200);
}

export async function handlePpcOperatorGrade(request, env, id) {
  if (!(await requireOwner(request, env))) {
    return notFound();
  }
  const applicant = await getApplicant(env, id);
  if (!applicant) {
    return notFound();
  }
  const body = await readBody(request, 4096);
  if (!body) {
    return bad('The change could not be read.');
  }
  const track = cleanTrack(body.track) || applicant.track;
  const grade = cleanGrade(track, body.grade);
  if (track === 'D' && !grade) {
    return bad('Choose a Works grade.');
  }
  const reason = cleanText(body.reason, MAX_REASON);
  if (reason.length < 3) {
    return bad('Record why the grade or track changed.');
  }
  const from = { track: applicant.track, grade: applicant.grade };
  const updatedAt = await updateApplicant(env, id, {
    displayName: applicant.displayName,
    track: track,
    grade: grade,
    startup: applicant.startup,
    holdings: applicant.holdings,
    holdingsMeta: applicant.holdingsMeta,
    state: applicant.state || {}
  });
  const type = from.track !== track ? 'track_changed' : 'grade_changed';
  await addEvent(env, id, type, 'operator', null, null, {
    from: from,
    to: { track: track, grade: grade },
    reason: reason
  });
  return json({ ok: true, updatedAt: updatedAt }, 200);
}

export async function handlePpcOperatorContentList(request, env) {
  if (!(await requireOwner(request, env))) {
    return notFound();
  }
  const versions = await listContentVersions(env);
  return json({ ok: true, versions: versions }, 200);
}

export async function handlePpcOperatorContentPublish(request, env) {
  if (!(await requireOwner(request, env))) {
    return notFound();
  }
  const body = await readBody(request, 4096);
  if (!body) {
    return bad('The version could not be read.');
  }
  const version = cleanText(body.version, 20);
  const verifiedOn = cleanText(body.verifiedOn, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(version) || !/^\d{4}-\d{2}-\d{2}$/.test(verifiedOn)) {
    return bad('Use a date in the form 2026-12-01 for both fields.');
  }
  const notes = cleanText(body.notes, 500);
  const row = await upsertContentVersion(env, version, verifiedOn, notes, 'operator');
  return json({ ok: true, version: row }, 201);
}

/* Exported for the operator page's own content load. */
export { GRADES };
