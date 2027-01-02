/* global MMGR */
/* SHARED CLOUD-LIST READ (owner report 2026-12-26): the launcher's sync
   chips and this dashboard's project cards both read GET /api/cloud/projects
   on the same boot, and user-changed reads it again - three identical
   requests inside one second, all out of the 30/min general bucket. One
   shared in-flight promise + a short good-result cache collapses them to a
   single request. Exposed on window because app.html's inline fetchCloudSync
   calls the same function. */
(function () {
  'use strict';
  let pending = null;
  let cached = null; // { at, out }
  window.__mmgrReadCloudProjects = function readCloudProjects(force) {
    const now = Date.now();
    if (!force && cached && now - cached.at < 3000) {
      return Promise.resolve(cached.out);
    }
    if (pending) {
      return pending;
    }
    pending = fetch('/api/cloud/projects', { method: 'GET', credentials: 'same-origin' })
      .then(function (res) {
        return res
          .json()
          .catch(function () {
            return null;
          })
          .then(function (data) {
            return { status: res.status, ok: res.ok, data: data };
          });
      })
      .then(
        function (out) {
          pending = null;
          if (out.ok) {
            cached = { at: Date.now(), out: out };
          }
          return out;
        },
        function (err) {
          pending = null;
          throw err;
        }
      );
    return pending;
  };
})();
/* ============================================================
   My MaNaGeR , "My Cloud Projects" dashboard (app.html launcher)
   A5-3 decision (2026-08-11): a signed-in Google owner sees every
   cloud-linked project under their account and can load any of
   them without re-entering the owner code , the Worker's
   GET /api/cloud/projects is session-gated (sub match) and
   POST /api/cloud/projects/:id/load accepts the linked owner
   session in place of a code.

   Self-contained on purpose: this file loads BEFORE mmgr-utils.js
   on app.html, so it must not touch MMGR.Utils. Zero inline
   handlers, zero dependencies beyond fetch + DOM. Every path
   degrades silently , a static host without the Worker API, or a
   missing session, simply leaves the section hidden.
   ============================================================ */
(function () {
  'use strict';

  const DASH = 'cloud-dash';
  const LIST = 'cloud-dash-list';
  const STATUS = 'cloud-dash-status';
  // NEW-UI-CREATION-BRIEF I1 follow-up (2026-08-14): the launcher rail also
  // carries a compact Cloud Projects accordion + an Upgrade to Premium button
  // in the rail footer , both fed by the SAME fetches as the main dashboard
  // (one network round-trip, two surfaces).
  const RAIL_CLOUD = 'rail-cloud-list';
  // The account's plan bar (Premium / Upgrade to Premium, plus Manage
  // subscription) lives in app.html's rail footer and is owned by
  // js/mmgr-billing-manage.js - the same module the admin panel uses. This
  // file no longer renders or fetches it (owner 2026-11-06: one control, in
  // the rail above the account row, for every signed-in person).

  function $(id) {
    return document.getElementById(id);
  }
  // OWNER 2026-11-17: a project created by the MCP server used to have no
  // cloud snapshot at all, so the launcher refused to open it ("no snapshot
  // yet") and the project could never be reached. The create path now seeds
  // one server-side; this is the client fallback for a row that predates
  // that, so an owner is never locked out of their own project. It builds the
  // SAME default state a fresh project has, pushes it as the first snapshot,
  // and returns it for the normal open path.
  function seedDefaultState(projectId, name) {
    try {
      const S = MMGR.State;
      if (!S || typeof S.getDefaultState !== 'function') {
        return null;
      }
      const st = S.getDefaultState();
      const title = name || projectId;
      st.projectId = projectId;
      st.projectName = title;
      if (st.charter && typeof st.charter === 'object') {
        st.charter.name = title;
      }
      st.updatedAt = new Date().toISOString();
      st.revision = 1;
      return st;
    } catch (e) {
      return null;
    }
  }
  async function pushFirstSnapshot(projectId, state) {
    try {
      const res = await fetch('/api/cloud/projects/' + encodeURIComponent(projectId) + '/save', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          state: state,
          syncMode: 'auto',
          baseUpdatedAt: state.updatedAt || null
        })
      });
      return res.ok;
    } catch (e) {
      return false;
    }
  }
  var escapeHtml =
    (MMGR.Utils && MMGR.Utils.escapeHtml) ||
    function (s) {
      return String(s === undefined || s === null ? '' : s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    };
  function fmtDate(iso) {
    if (!iso) {
      return 'never synced';
    }
    try {
      const d = new Date(iso);
      return isNaN(d.getTime())
        ? String(iso)
        : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    } catch (e) {
      return String(iso);
    }
  }
  function setStatus(msg, isErr) {
    const el = $(STATUS);
    if (el) {
      el.textContent = msg || '';
      el.style.color = isErr ? 'var(--danger)' : '';
    }
  }

  // One plain sentence per real cause. The server answers 403 for BOTH "no
  // session" and "not linked", so the honest distinction is what the user can
  // DO about it - sign in again, use the right account, recover the project,
  // or simply wait.
  function loadRefusal(status, retryAfter) {
    if (status === 401) {
      return 'Your sign-in has expired. Sign in again to open this project.';
    }
    if (status === 403) {
      return 'This project is not linked to the account you are signed in with. Sign in with the account that created it, or ask its owner to share it with you.';
    }
    if (status === 404) {
      return 'That project no longer exists in the cloud. Check Recover in the cloud drawer.';
    }
    if (status === 410) {
      return 'That project was deleted. Restore it from Recover before opening it.';
    }
    if (status === 429) {
      const secs = Number(retryAfter) > 0 ? Math.ceil(Number(retryAfter)) : 15;
      return (
        'Too many requests in a row just now. Try again in ' +
        secs +
        ' second' +
        (secs === 1 ? '' : 's') +
        ' - your projects are still listed here.'
      );
    }
    if (status >= 500) {
      return 'The cloud service could not answer (error ' + status + '). Try again in a moment.';
    }
    return 'That project could not be opened (error ' + status + '). Try again.';
  }

  // ---- HAVE A CODE? (owner 2026-09-20) -------------------------------------
  // The #code-entry section on app.html shipped as markup only (P2-14): its
  // data-action had no handler and mmgr-cloud.js is not in this bundle, so
  // the button was a dead end. This wires it end to end, mirroring the
  // My Cloud Projects load path: lookup the code (POST /api/cloud/codes/lookup
  // resolves ANY code - owner, editor, viewer, client - to its project),
  // pull the snapshot with the code as the credential, seed the same
  // session/local slots mmgr-cloud.js reads on project.html, then navigate.
  const CODE_IN = 'code-entry-in';
  const CODE_BTN = 'code-entry-btn';
  const CODE_STATUS = 'code-entry-status';
  function codeStatus(msg, isErr) {
    const el = $(CODE_STATUS);
    if (el) {
      el.textContent = msg || '';
      el.style.color = isErr ? 'var(--danger)' : '';
    }
  }
  function normalizeCode(raw) {
    const s = String(raw || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    // Shapes: the 16-char owner/editor/viewer code (grouped with dashes) and
    // the plain client code - 10 chars since S-1, 8 chars on codes issued
    // before it. Only the 16-char shape gets grouped; the rest pass through.
    if (s.length === 16) {
      return s.slice(0, 4) + '-' + s.slice(4, 8) + '-' + s.slice(8, 12) + '-' + s.slice(12, 16);
    }
    return s;
  }
  function isCodeShape(code) {
    if (/^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/.test(code)) {
      return true;
    }
    // Plain codes: the 10-character client code issued since S-1 (the
    // launcher gate here still assumed the old 8-char one and refused every
    // NEW client code - CI run 39210381851 P10a, and a real client could not
    // open the project at all). The server is the authority on whether a code
    // resolves; the launcher only catches an obvious typo before a round trip.
    return /^[A-Z2-9]{8,16}$/.test(code);
  }
  function roleHeader(role, code) {
    if (role === 'owner') {
      return { 'X-Owner-Code': code };
    }
    if (role === 'view') {
      return { 'X-View-Code': code };
    }
    if (role === 'client') {
      return { 'X-Client-Code': code };
    }
    return { 'X-Editor-Code': code };
  }
  async function codeEntryOpen() {
    const inp = $(CODE_IN);
    const code = normalizeCode(inp && inp.value);
    if (!isCodeShape(code)) {
      codeStatus(
        'That code is not complete. Codes look like ABCD-EFGH-JKLM-NPQR, or 8 to 10 letters and numbers.',
        true
      );
      return;
    }
    const btn = $(CODE_BTN);
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Checking\u2026';
    }
    codeStatus('Checking the code\u2026', false);
    try {
      const lookRes = await fetch('/api/cloud/codes/lookup', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code })
      });
      const look = await lookRes.json().catch(function () {
        return {};
      });
      if (!lookRes.ok || !look || !look.ok) {
        const err = look && look.error;
        codeStatus(
          err === 'code_expired'
            ? 'This code expired' +
                (look.expiresAt ? ' on ' + String(look.expiresAt).slice(0, 10) : '') +
                '. Ask for a new one.'
            : 'That code was not accepted. Check it and try again.',
          true
        );
        return;
      }
      if (look.deleted) {
        codeStatus('The project this code belongs to was deleted by its admin.', true);
        return;
      }
      const pid = look.projectId;
      if (!pid || !/^[A-Za-z0-9_-]{1,64}$/.test(pid)) {
        codeStatus('That code was not accepted. Check it and try again.', true);
        return;
      }
      // Pull the snapshot with the code as the credential (owner codes
      // authenticate /load too - the server accepts either path).
      const loadRes = await fetch('/api/cloud/projects/' + encodeURIComponent(pid) + '/load', {
        method: 'POST',
        credentials: 'same-origin',
        headers: Object.assign({ 'Content-Type': 'application/json' }, roleHeader(look.role, code)),
        body: JSON.stringify({})
      });
      const data = await loadRes.json().catch(function () {
        return {};
      });
      if (!loadRes.ok || !data || !data.ok) {
        const err = data && data.error;
        codeStatus(
          err === 'code_revoked'
            ? 'This code was revoked by the project admin. Ask for a new one.'
            : err === 'project_deleted'
              ? 'The project this code belongs to was deleted by its admin.'
              : 'Could not open the project with this code. Try again in a moment.',
          true
        );
        return;
      }
      if (!data.state) {
        codeStatus(
          'This project has no cloud snapshot yet. Ask the owner to save it once, then use the code again.',
          true
        );
        return;
      }
      try {
        if (window.MMGR.Utils.protectLocal(pid, data.state, codeStatus)) {
          return;
        }
        localStorage.setItem('mmgr_unlocked_' + pid, '1');
        localStorage.setItem('mmgr_state_' + pid, JSON.stringify(data.state));
        localStorage.setItem('mmgr_scope_' + pid, look.role === 'view' ? 'readonly' : 'full');
        // Seed the SAME slots mmgr-cloud.js reads, so the opened project keeps
        // the credential for Save/Load without re-entry. I-1 fix (2026-11-08):
        // the owner code now lives in localStorage (getCode reads it there), so
        // an owner code entered here must be seeded there too - this also lets
        // the signed-in account auto-claim the project after signing in.
        if (look.role === 'owner') {
          localStorage.setItem('mmgr_cloud_code_' + pid, code);
        } else {
          sessionStorage.setItem('mmgr_cloud_ecode_' + pid, code);
          sessionStorage.setItem(
            'mmgr_cloud_escope_' + pid,
            JSON.stringify({
              label:
                data.editorLabel ||
                data.viewerLabel ||
                (look.role === 'client' ? 'Client' : 'Editor'),
              sections: data.scope || data.sections || [],
              role: look.role
            })
          );
        }
      } catch (e) {
        codeStatus('Storage is blocked in this browser , the project could not be opened.', true);
        return;
      }
      codeStatus('Opening ' + pid + '\u2026', false);
      window.location.href = '/project?id=' + encodeURIComponent(pid);
    } catch (e) {
      codeStatus('Could not reach the cloud service , check your connection and try again.', true);
    } finally {
      if (btn && document.body.contains(btn)) {
        btn.disabled = false;
        btn.innerHTML =
          '<svg class="ico" aria-hidden="true"><use href="css/mmgr-icons.svg#i-arrow-right"></use></svg> Open project';
      }
    }
  }

  // Rail Cloud Projects accordion content. Compact rows; clicking one loads
  // the project through the SAME data-cd-load path as the dashboard cards.
  function renderRailCloud(projects) {
    const list = $(RAIL_CLOUD);
    if (!list) {
      return;
    }
    if (!projects || !projects.length) {
      list.innerHTML =
        '<div class="db-sub-empty">No cloud projects yet. Link one from any project\'s Cloud section.</div>';
      return;
    }
    list.innerHTML = projects
      .map(function (p) {
        const title = p.label || p.projectId || 'Unnamed project';
        return (
          '<button type="button" class="db-project" data-cd-load="' +
          escapeHtml(p.projectId) +
          '" title="Open ' +
          escapeHtml(title) +
          ' from the cloud">' +
          '<span class="db-project-ico"><svg class="ico" aria-hidden="true"><use href="css/mmgr-icons.svg#i-cloud"></use></svg></span>' +
          '<span class="db-project-name">' +
          escapeHtml(title) +
          '</span>' +
          '</button>'
        );
      })
      .join('');
  }
  function setRailCloudEmpty(msg) {
    const list = $(RAIL_CLOUD);
    if (list) {
      list.innerHTML =
        '<div class="db-sub-empty">' + escapeHtml(msg || 'No cloud projects.') + '</div>';
    }
  }

  // ---- Skeleton loading states (2026-09-29) ----
  // While the project list fetches, placeholder cards paint instead of the
  // section being invisible-then-pop. Pure builders (no user data, nothing
  // to escape); the sheen comes from .skel-box in css/mmgr.css.
  /* OWNER 2026-11-19 (chrome-truth): the launcher's two bespoke skeletons are
     gone - the shared module owns the shape now (js/app/skeleton.js). Kept as
     thin delegates so every existing call site and the aria-busy handling stay
     exactly where they were. */
  function dashSkeleton() {
    const S = window.MMGR && window.MMGR.Skeleton;
    // ok: static skeleton template strings only (js/app/skeleton.js)
    return S && S.skeletonHtml ? S.skeletonHtml('cloud') : '';
  }
  function railSkeleton() {
    const S = window.MMGR && window.MMGR.Skeleton;
    // ok: static skeleton template strings only (js/app/skeleton.js)
    return S && S.skeletonHtml ? S.skeletonHtml('rail') : '';
  }

  // ---- THE LIST'S LAST GOOD ANSWER (owner report 2026-10-31) ------------
  // "Cloud projects disappear after a hard refresh": every failure path below
  // used to HIDE the section, so one slow or failed request emptied the only
  // door to a project this device has not opened yet - and the status line
  // blamed the host ("Cloud sync is unavailable") or the account ("Sign in")
  // even for a signed-in owner with a full list a second earlier. The last
  // good answer is now kept on the device and painted FIRST, so a refresh
  // shows the real list immediately and a failure is a note, not a wipeout.
  // This is a DISPLAY cache only: it holds what the server already returned
  // to this browser, nothing more, and /load still gates every open.
  const CACHE_KEY = 'mmgr_cloud_dash_cache';
  function readCache() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      const c = raw ? JSON.parse(raw) : null;
      return c && Array.isArray(c.projects) ? c : null;
    } catch (e) {
      return null;
    }
  }
  function writeCache(projects) {
    try {
      localStorage.setItem(
        CACHE_KEY,
        JSON.stringify({ at: new Date().toISOString(), projects: projects })
      );
    } catch (e) {
      /* display cache is best-effort */
    }
  }
  function dropCache() {
    try {
      localStorage.removeItem(CACHE_KEY);
    } catch (e) {
      /* ignore */
    }
  }

  // OWNER 2026-11-27: the first read on a slow edge left the section looking
  // empty. A thin line travels across it while the list is being read; a
  // background refresh of cards already on screen stays silent.
  function setListProgress(on) {
    const bar = $('cloud-progress');
    if (bar) {
      bar.hidden = !on;
      // OWNER 2026-11-29: the travelling line says "alive", the percentage
      // says "how long". Guarded because this module is deliberately
      // standalone on app.html and may load before the shared helper.
      const progress = window.MMGR && window.MMGR.Progress;
      if (progress) {
        if (on) {
          progress.start('cloudList', bar, {
            label: 'Loading projects',
            place: 'after',
            etaMs: 9000
          });
        } else {
          progress.stop('cloudList');
        }
      }
    }
  }

  // ---- fetch the session-gated project list ----
  // `force` bypasses the shared read cache (used after a held project was
  // actually claimed, so the new row appears at once).
  async function loadList(force) {
    const dash = $(DASH);
    const list = $(LIST);
    if (!dash || !list) {
      return;
    }
    // Paint the device's last good list straight away. A hard refresh shows
    // the real cards while the request is in flight; a failed request then
    // has something honest to fall back to instead of an empty section.
    const cached = readCache();
    if (cached) {
      paintList(cached.projects);
    }
    // Paint skeletons BEFORE the fetch so the section shows progress instead
    // of popping in. The offline catch below hides it again immediately, so
    // static-host visitors never see a shimmer over a hanging request.
    dash.hidden = false;
    if (!cached) {
      dash.setAttribute('aria-busy', 'true');
      setListProgress(true);
      list.innerHTML = dashSkeleton();
      const railPre = $(RAIL_CLOUD);
      if (railPre && !railPre.hidden && !railPre.innerHTML.trim()) {
        railPre.innerHTML = railSkeleton();
      }
    }
    let out;
    try {
      // app.html exposes one shared reader for the cloud list; using it keeps
      // this dashboard and the launcher's sync chips on a single request.
      if (typeof window.__mmgrReadCloudProjects === 'function') {
        out = await window.__mmgrReadCloudProjects(!!force);
      } else {
        const res = await fetch('/api/cloud/projects', {
          method: 'GET',
          credentials: 'same-origin'
        });
        let data = null;
        try {
          data = await res.json();
        } catch (e) {
          data = null;
        }
        out = { status: res.status, ok: res.ok, data: data };
      }
    } catch (e) {
      // Offline / static host: keep whatever the device already showed and say
      // so plainly. Nothing cached means there is nothing honest to show.
      keepOrHide(
        'Showing the last cloud list saved on this device. The cloud service could not be reached.'
      );
      return;
    }
    if (!out || !out.ok) {
      const status = out ? out.status : 0;
      if (status === 401 || status === 403) {
        // A real signed-out answer: never keep another account's list.
        dropCache();
        dash.hidden = true;
        dash.removeAttribute('aria-busy');
        setListProgress(false);
        // ...and out of the DOM: a hidden section that still holds account
        // project names is one devtools tab away from the next person.
        list.innerHTML = '';
        setRailCloudEmpty('Sign in to see your cloud projects.');
        return;
      }
      keepOrHide('Showing the last cloud list saved on this device (error ' + status + ').');
      return;
    }
    const data = out.data;
    if (!data) {
      keepOrHide('Showing the last cloud list saved on this device. Its answer was unreadable.');
      return;
    }
    const projects = data && data.ok && Array.isArray(data.projects) ? data.projects : null;
    if (!projects) {
      keepOrHide('Showing the last cloud list saved on this device. Its answer was unreadable.');
      return;
    }
    setStatus('');
    writeCache(projects);
    paintList(projects);
  }

  // A request failed AFTER boot: keep the cards on screen when the device has
  // a list, and state the failure in the status line. Falls back to the old
  // hide-and-forget behaviour only when there is nothing cached.
  function keepOrHide(msg) {
    const dash = $(DASH);
    if (!dash) {
      return;
    }
    dash.removeAttribute('aria-busy');
    setListProgress(false);
    const cached = readCache();
    if (cached) {
      paintList(cached.projects);
      setStatus(msg, true);
      return;
    }
    dash.hidden = true;
    setRailCloudEmpty('Could not load cloud projects.');
  }

  // One painter for both the fetch and the cache, so the two can never drift.
  function paintList(projects) {
    const dash = $(DASH);
    const list = $(LIST);
    if (!dash || !list) {
      return;
    }
    dash.hidden = false;
    dash.removeAttribute('aria-busy');
    setListProgress(false);
    renderRailCloud(projects);
    if (!projects.length) {
      list.innerHTML =
        '<div class="cd-empty">No cloud-linked projects under this account yet. Link one from any project\'s Cloud section (Create Cloud Project).</div>';
      return;
    }
    list.innerHTML = projects
      .map(function (p) {
        const title = p.label || p.projectId || 'Unnamed project';
        const when = p.updatedAt
          ? 'Last saved ' + fmtDate(p.updatedAt)
          : 'Created ' + fmtDate(p.createdAt);
        const snap = p.hasSnapshot
          ? ''
          : '<div class="cd-meta">No snapshot saved yet. Open it to save the first one.</div>';
        // PART F T9: adopted (shared) projects render a role chip so a
        // recipient knows what a code grants before opening (read-only vs
        // scoped edit). LAUNCHER DELETE (owner 2026-08-17): every card now
        // carries the 3-dot menu , the OWNER gets "Delete project" (confirm +
        // undo toast); a shared card gets "Remove from my list" (unpin , the
        // owner's main version is never touched by anyone but the owner). A
        // shared card whose owner deleted the project renders DISCONTINUED:
        // no Load button, a notice that it can no longer be opened or
        // updated, and a Remove action (the prompted cleanup).
        const shared = p.accessRole && p.accessRole !== 'owner';
        const disc = !!p.discontinued;
        const chip = shared
          ? '<span class="cd-role">' +
            escapeHtml(p.accessRole === 'view' ? 'viewer' : 'editor') +
            '</span>'
          : '';
        // OWNER 2026-09-13: owner cards get a 3-dot menu again with TWO items:
        // (1) Save offline copy - pulls the cloud snapshot into this device as
        // a real, editable local project (appears in the launcher grid + admin
        // panel; the old offline-copy feature was view-only and buried in the
        // project drawer). (2) Delete project - the documented confirm+undo
        // flow (openDeleteConfirm machinery existed but was never rendered).
        // Shared cards keep unpin-only.
        const ownerMenu =
          !shared && !disc
            ? '<button type="button" class="cd-menu-item" role="menuitem" data-cd-copy="' +
              escapeHtml(p.projectId) +
              '">' +
              '<svg class="ico" aria-hidden="true"><use href="css/mmgr-icons.svg#i-download"></use></svg> Save offline copy</button>' +
              '<button type="button" class="cd-menu-item cd-menu-danger" role="menuitem" data-cd-del="' +
              escapeHtml(p.projectId) +
              '" data-cd-del-name="' +
              escapeHtml(title) +
              '">' +
              '<svg class="ico" aria-hidden="true"><use href="css/mmgr-icons.svg#i-x"></use></svg> Delete project</button>'
            : '';
        const menuItem = shared
          ? '<button type="button" class="cd-menu-item" role="menuitem" data-cd-unpin="' +
            escapeHtml(p.projectId) +
            '"' +
            (disc ? ' data-cd-disc="1"' : '') +
            '>' +
            '<svg class="ico" aria-hidden="true"><use href="css/mmgr-icons.svg#i-x"></use></svg> ' +
            (disc ? 'Remove discontinued project' : 'Remove from my list') +
            '</button>'
          : ownerMenu;
        const discBanner = disc
          ? '<div class="cd-disc" role="note"><svg class="ico" aria-hidden="true"><use href="css/mmgr-icons.svg#i-alert-triangle"></use></svg> Discontinued , the admin deleted this project. It can no longer be opened or updated. Remove it from your list.</div>'
          : '';
        const discRemove = disc
          ? '<button type="button" class="btn btn-n btn-s" data-cd-unpin="' +
            escapeHtml(p.projectId) +
            '" data-cd-disc="1" title="Remove this discontinued project from your list">Remove</button>'
          : '';
        const hasMenu = !!menuItem;
        /* OWNER 2026-11-10 (Wave 1): one card language. A cloud card is a
           .pcard with the same gold top band, the same status dot and label,
           and the same foot; the whole card is the open target, so the Load
           button is gone. The overlay .cd-hit is a real button (keyboard and
           screen readers get one obvious target) and the 3-dot menu stays
           above it at z-index 3, so no button is nested in another. */
        const status = (p.status || 'active').toLowerCase();
        const statusLabel = status.replace('-', ' ');
        const statusDot =
          {
            active: 'g',
            completed: 'g',
            planning: 'b',
            'on-hold': 'a',
            blocked: 'r',
            closed: 'b'
          }[status] || '';
        const who = p.linkedName
          ? (shared ? 'Shared by ' : 'Created by ') + escapeHtml(p.linkedName) + '. '
          : '';
        return (
          // OWNER 2026-11-19 (surface-language): the accent band says which
          // list a card belongs to - cloud projects carry it on the BOTTOM,
          // projects shared with me carry it on the LEFT, local projects keep
          // the top band they inherit from .pcard. See --pc-band in
          // css/src/35-workspace.css (and its inline twin in app.html).
          '<div class="cd-card pcard ' +
          (shared ? 'pc-band-l' : 'pc-band-b') +
          (disc ? ' cd-disc-card' : '') +
          '" role="listitem">' +
          (disc
            ? ''
            : '<button type="button" class="cd-hit" data-cd-load="' +
              escapeHtml(p.projectId) +
              '" aria-label="Open ' +
              escapeHtml(title) +
              '"></button>') +
          (hasMenu
            ? '<button type="button" class="cd-menu" data-cd-menu="' +
              escapeHtml(p.projectId) +
              '" aria-haspopup="menu" aria-expanded="false" aria-label="Project options for ' +
              escapeHtml(title) +
              '"><svg class="ico" aria-hidden="true"><use href="css/mmgr-icons.svg#i-more"></use></svg></button>' +
              '<div class="cd-menu-pop" hidden role="menu" data-cd-menu-pop="' +
              escapeHtml(p.projectId) +
              '" aria-label="Options for ' +
              escapeHtml(title) +
              '">' +
              menuItem +
              '</div>'
            : '') +
          '<div class="pc-head"><div class="pc-title">' +
          escapeHtml(title) +
          chip +
          '</div></div>' +
          '<div class="pc-desc">' +
          who +
          escapeHtml(when) +
          '.</div>' +
          discBanner +
          snap +
          '<div class="pc-foot"><span class="pc-status"><span class="sdot ' +
          statusDot +
          '"></span>' +
          escapeHtml(statusLabel) +
          '</span>' +
          (disc
            ? ''
            : '<span class="pc-cta"><svg class="ico" aria-hidden="true"><use href="css/mmgr-icons.svg#i-arrow-right"></use></svg> Open</span>') +
          '</div>' +
          (disc ? '<div class="cd-actions">' + discRemove + '</div>' : '') +
          '</div>'
        );
      })
      .join('');
  }

  // ---- THE ACCOUNT PLAN BAR is NOT rendered here ----
  // Owner 2026-11-06: the Premium / Upgrade to Premium bar belongs in the rail
  // footer, directly above the signed-in row, and it must appear for EVERY
  // signed-in person. app.html owns that markup and js/mmgr-billing-manage.js
  // renders it (Premium badge, Manage subscription, typed-CANCEL), so this
  // module stays out of it. This block used to render the same control from
  // the project-list path behind a configured:true gate, which is exactly why
  // the bar went missing after signing in.
  // ---- Load a project via the linked owner session ----
  async function loadProject(projectId) {
    // projectId is sanitized server-side to [A-Za-z0-9_-] at create, so the
    // attribute selector is safe without CSS.escape. Find the card by its
    // data-cd-load button to flip that button's label while loading.
    const list = $(LIST);
    let card = null;
    if (list) {
      for (let i = 0; i < list.children.length; i++) {
        if (list.children[i].querySelector('[data-cd-load="' + projectId + '"]')) {
          card = list.children[i];
          break;
        }
      }
    }
    // Wave 1 (2026-11-10): the card opens through its overlay .cd-hit button,
    // so the loading state dims the whole card instead of relabelling a Load
    // control that no longer exists.
    const target = card ? card.querySelector('.cd-hit') : null;
    if (target) {
      target.disabled = true;
      target.setAttribute('aria-busy', 'true');
    }
    if (card) {
      card.classList.add('is-opening');
    }
    setStatus('');
    try {
      // OWNER REPORT 2026-11-30 + 2026-12-26: a transient refusal (a busy
      // edge, a rate limit) used to look identical to "this project is not
      // yours" and the card just stopped. A 5xx gets one short retry; a 429
      // waits the server's own Retry-After (a fixed 1.2s retry always landed
      // inside the same 60s window and failed again) and retries once when
      // that wait is short. The list stays on screen either way.
      const postLoad = function () {
        return fetch('/api/cloud/projects/' + encodeURIComponent(projectId) + '/load', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({})
        });
      };
      const retryAfterOf = function (response, fallback) {
        let n = NaN;
        try {
          n = Number(response && response.headers && response.headers.get('Retry-After'));
        } catch (e) {
          n = NaN;
        }
        if (!Number.isFinite(n) || n <= 0) {
          return fallback;
        }
        return Math.min(60, Math.ceil(n));
      };
      let res = await postLoad();
      if (!res.ok && res.status === 429) {
        const wait = retryAfterOf(res, 15);
        if (wait <= 20) {
          setStatus(
            'The cloud is busy. Trying again in ' +
              wait +
              ' second' +
              (wait === 1 ? '' : 's') +
              '\u2026',
            false
          );
          await new Promise(function (resolve) {
            setTimeout(resolve, wait * 1000);
          });
          res = await postLoad();
        }
      } else if (!res.ok && res.status >= 500) {
        await new Promise(function (resolve) {
          setTimeout(resolve, 1200);
        });
        res = await postLoad();
      }
      if (!res.ok) {
        // The old line said "not linked to the signed-in account" for EVERY
        // refusal, including a signed-out tab, a deleted project and a rate
        // limit - so it sent the owner hunting for the wrong problem. Each
        // status now says what actually happened and what to do about it.
        const wait = res.status === 429 ? retryAfterOf(res, 15) : 0;
        const why = loadRefusal(res.status, wait);
        setStatus(why, true);
        // A blocked open is a product problem, not a crash: report it so the
        // logbook shows which project and which status, and auto-close it the
        // moment the same action succeeds on this device.
        try {
          if (window.MMGR && typeof window.MMGR.reportHandled === 'function') {
            window.MMGR.reportHandled(why + ' (HTTP ' + res.status + ')', 'cloud-load');
          }
        } catch (e) {
          /* the logbook never breaks the page that reports to it */
        }
        return;
      }
      const data = await res.json();
      if (!data || !data.ok) {
        // A 200 that says no is a server-side refusal: say so and record it,
        // because this is the branch that used to be a dead end with no clue.
        const why =
          'The cloud service refused to open that project. Try again, or save it to the cloud once from its own Cloud section.';
        setStatus(why, true);
        try {
          if (window.MMGR && typeof window.MMGR.reportHandled === 'function') {
            window.MMGR.reportHandled(
              why + (data && data.error ? ' (' + String(data.error).slice(0, 80) + ')' : ''),
              'cloud-load'
            );
          }
        } catch (e) {
          /* the logbook never breaks the page that reports to it */
        }
        return;
      }
      if (!data.state && (data.role === 'owner' || !data.role)) {
        const seeded = seedDefaultState(projectId, data.label);
        if (seeded) {
          await pushFirstSnapshot(projectId, seeded);
          data.state = seeded;
        }
      }
      if (data.state) {
        let deviceId;
        try {
          deviceId = openDeviceId(projectId, data);
          if (window.MMGR.Utils.protectLocal(deviceId, data.state, setStatus, projectId)) {
            return;
          }
          if (!data.teamRole && (data.role === 'owner' || !data.role)) {
            stampCloudLinkInRegistry(projectId, deviceId, data.state.status);
            if (deviceId !== projectId) {
              localStorage.setItem('mmgr_cloud_id_' + deviceId, projectId);
            }
          }
          localStorage.setItem('mmgr_unlocked_' + deviceId, '1');
          localStorage.setItem('mmgr_scope_' + deviceId, 'full');
          localStorage.setItem('mmgr_state_' + deviceId, JSON.stringify(data.state));
          // PART F T9: a load through an adoption row returns the LIVE code
          // role + scope , seed the same session slot mmgr-cloud.js writes
          // (escopeKey) so the opened project applies the grant: viewers drop
          // into read-only from boot, editors get only their granted sections.
          // Without this, a pinned shared project would open full-access on
          // the client (the server still enforces, but the UI must match).
          if (data.role === 'view' || data.role === 'editor') {
            try {
              sessionStorage.setItem(
                'mmgr_cloud_escope_' + projectId,
                JSON.stringify({
                  label:
                    data.editorLabel ||
                    data.viewerLabel ||
                    (data.role === 'view' ? 'Viewer' : 'Editor'),
                  sections: data.scope || [],
                  role: data.role === 'view' ? 'view' : 'editor'
                })
              );
              if (data.role === 'view') {
                localStorage.setItem('mmgr_scope_' + projectId, 'readonly');
              }
            } catch (e) {
              /* ignore , server still enforces */
            }
          }
          // RBAC sprint 2: a named member opening a project from "Shared with
          // me". The load answers role editor/client like an adoption does, so
          // this block runs AFTER and re-stamps the slot with teamRole - that
          // field is what the header banner, the access-removed poll and the
          // credential selector read. A team client also becomes read-only.
          if (data.teamRole) {
            try {
              sessionStorage.setItem(
                'mmgr_cloud_escope_' + projectId,
                JSON.stringify({
                  label: 'Team ' + data.teamRole,
                  sections: data.teamRole === 'client' ? data.sections || [] : data.scope || [],
                  role: data.teamRole === 'client' ? 'client' : 'team',
                  teamRole: data.teamRole
                })
              );
              if (data.teamRole === 'client') {
                localStorage.setItem('mmgr_scope_' + projectId, 'readonly');
              }
            } catch (e) {
              /* ignore , server still enforces */
            }
          }
        } catch (e) {
          setStatus(
            e.message === 'Unlinked local copy'
              ? 'A separate local project uses this ID. Its data was kept. Open the cloud project in a different profile.'
              : 'Storage unavailable , could not open the project.',
            true
          );
          return;
        }
        // Opens the project viewer with the same ?id= entry the editor-code
        // unlock uses.
        try {
          if (window.MMGR && typeof window.MMGR.reportSuccess === 'function') {
            window.MMGR.reportSuccess('cloud-load');
          }
        } catch (e) {
          /* the logbook never breaks the page that reports to it */
        }
        window.location.href = '/project?id=' + encodeURIComponent(deviceId);
        return;
      }
      // PART F T9: no snapshot yet , the OLD copy told the user to open it
      // once from "its Cloud section", which only makes sense for the OWNER.
      // A recipient who pinned a shared project has no Cloud section for
      // someone else's project , explain clearly instead of dead-ending.
      setStatus(
        data.role === 'view' || data.role === 'editor'
          ? 'This shared project has no cloud snapshot yet. The admin needs to save it once first, then it will open here.'
          : 'This project has no cloud snapshot yet. Open it once from its Cloud section (Save to Cloud) and it will appear here.',
        true
      );
    } catch (e) {
      setStatus('Could not reach the cloud service.', true);
    } finally {
      if (target) {
        target.disabled = false;
        target.removeAttribute('aria-busy');
      }
      if (card) {
        card.classList.remove('is-opening');
      }
    }
  }

  // ---- RESTORE TO OFFLINE VIEW (owner 2026-09-13) -----------------------
  // A cloud project only existed in the cloud on a new device: the launcher
  // grid had no door to turn it into a local project, and the project-page
  // offline-copy feature is view-only by design. This pulls the cloud
  // snapshot (session-gated /load - the owner is signed in) and writes the
  // exact shape admin-created local projects use: an mmgr_admin_projects
  // entry + mmgr_state_<id> + unlock/scope keys. The project then opens
  // from the grid like any local one, editable, and re-syncs to the cloud.
  // Owner-only path (shared cards never render this action); duplicate ids
  // are refused locally with a plain message.
  async function saveOfflineCopy(projectId) {
    setStatus('Saving offline copy…');
    try {
      const res = await fetch('/api/cloud/projects/' + encodeURIComponent(projectId) + '/load', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      const data = await res.json().catch(function () {
        return {};
      });
      if (!res.ok || !data.ok) {
        setStatus((data && data.error) || 'Could not fetch the cloud snapshot.', true);
        return;
      }
      if (!data.state && (data.role === 'owner' || !data.role)) {
        // OWNER 2026-11-17: a snapshotless row (an older agent-created
        // project) still opens - seed the first snapshot instead of refusing.
        const seeded = seedDefaultState(projectId, data.label);
        if (seeded) {
          await pushFirstSnapshot(projectId, seeded);
          data.state = seeded;
        }
      }
      if (!data.state) {
        setStatus('No cloud snapshot yet. Open the project and save it once first.', true);
        return;
      }
      if (data.teamRole || (data.role && data.role !== 'owner')) {
        setStatus('Only the project owner can save a linked device copy.', true);
        return;
      }
      const list = JSON.parse(localStorage.getItem('mmgr_admin_projects') || '[]');
      const deviceId = ownerDeviceId(projectId, list);
      if (list.some(p => p?.id === deviceId)) {
        setStatus(
          'This project already exists on this device - opening it from the grid uses your local copy.',
          true
        );
        return;
      }
      const title =
        data.label ||
        (data.state && data.state.charter && data.state.charter.projectName) ||
        projectId;
      // SAME-DEVICE LINK (owner 2026-09-21): a copy drawn from the cloud is
      // linked to its cloud twin the moment it lands - the registry record
      // carries cloudId + the session marker, so admin/boot adopt sees it
      // and the launcher chip reads Synced. No code is stored (the session
      // is the credential). Stamped on the record BEFORE the registry write
      // (a post-write helper call would be clobbered by this same line).
      list.push({
        id: projectId,
        title: title,
        description: 'Restored from your cloud copy, linked to it.',
        status: data.state.status || 'active',
        file: 'project.html?id=' + encodeURIComponent(projectId),
        code: '',
        codeHash: null,
        cloudId: projectId,
        cloudOwnerCode: 'session'
      });
      try {
        if (window.MMGR.Utils.protectLocal(projectId, data.state, setStatus)) {
          return;
        }
        localStorage.setItem('mmgr_admin_projects', JSON.stringify(list));
        localStorage.setItem('mmgr_state_' + projectId, JSON.stringify(data.state));
        localStorage.setItem('mmgr_unlocked_' + projectId, '1');
        localStorage.setItem('mmgr_scope_' + projectId, 'full');
      } catch (e) {
        setStatus('Storage unavailable - could not save the offline copy.', true);
        return;
      }
      notify(
        '"' +
          title +
          '" saved to this device, linked to its cloud copy. It opens from your project grid.',
        'ok'
      );
      setStatus('');
      renderCardsIfPresent();
    } catch (e) {
      setStatus('Could not reach the cloud service.', true);
    }
  }
  /* SAME-DEVICE LINK (owner 2026-09-21): stamp cloudId + the session marker
     into the admin registry record for a project drawn from the cloud. The
     record must already exist (saveOfflineCopy pushes it first). Never
     overwrites a DIFFERENT existing cloud link - only fills an empty one. */
  function stampCloudLinkInRegistry(projectId, deviceId, status) {
    try {
      var raw = localStorage.getItem('mmgr_admin_projects');
      var list = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(list)) {
        list = [];
      }
      for (var i = 0; i < list.length; i++) {
        if (list[i] && list[i].id === deviceId) {
          list[i].cloudId = projectId;
          list[i].cloudOwnerCode ||= 'session';
          if (status) {
            list[i].status = status;
          }
          localStorage.setItem('mmgr_admin_projects', JSON.stringify(list));
          return;
        }
      }
    } catch (e) {
      /* best-effort link stamping - never block the restore */
    }
  }

  // The launcher grid lives in app.html's inline script; refresh it when we
  // are on that page (the cloud dash and the grid share the page).
  function renderCardsIfPresent() {
    try {
      if (typeof window.renderCards === 'function') {
        window.renderCards();
      }
    } catch (e) {
      /* grid not on this page */
    }
  }

  // ---- PART F T9: unpin an adopted (shared) project ----
  // Recipient-only action: DELETE /api/cloud/projects/:id/adopt drops the
  // adoption row. The owner's project is never touched , the row is keyed on
  // the recipient's own sub. On success the list reloads without the card.
  // LAUNCHER DELETE (2026-08-17): a DISCONTINUED project (the owner deleted
  // the main version) is removed the same way , the recipient only ever
  // clears their own pin; there is nothing left to restore on their side.
  async function unpinProject(projectId, discontinued) {
    setStatus(discontinued ? 'Removing discontinued project…' : 'Removing from your list…');
    try {
      const res = await fetch('/api/cloud/projects/' + encodeURIComponent(projectId) + '/adopt', {
        method: 'DELETE',
        credentials: 'same-origin'
      });
      const data = await res.json().catch(function () {
        return {};
      });
      if (!res.ok || !data.ok) {
        setStatus((data && data.error) || 'Could not remove the project.', true);
        return;
      }
      notify(
        discontinued
          ? 'Discontinued project removed from your list.'
          : 'Removed. The project is gone from your list.',
        'ok'
      );
      setStatus('');
      loadList();
    } catch (e) {
      setStatus('Could not reach the cloud service.', true);
    }
  }

  // ---- LAUNCHER DELETE (owner 2026-08-17) -------------------------------
  // The owner's 3-dot menu "Delete project" opens the #cdm confirm sheet
  // (static markup on app.html , driven entirely from here, zero inline
  // handlers) with the project name filled in; confirming calls the
  // existing session-gated POST .../delete (owner-only soft delete) and
  // surfaces an Undo pill for the ~5s window, mirroring the admin panel's
  // delete flow. Shared cards NEVER reach this path , their menu only ever
  // offers remove-from-my-list (the owner alone can delete the main version).
  let _pendingDelete = null;
  function openDeleteConfirm(projectId, name) {
    _pendingDelete = { id: projectId, name: name || projectId };
    const d = document.getElementById('cdm-desc');
    if (d) {
      d.textContent =
        'Deleting “' +
        (name || projectId) +
        '” removes it from Projects. Everyone you shared it with will lose access.';
    }
    const err = document.getElementById('cdm-err');
    if (err) {
      err.textContent = '';
    }
    const m = document.getElementById('cdm');
    if (m) {
      m.showModal();
      m.oncancel = closeDeleteConfirm;
    }
  }
  function closeDeleteConfirm() {
    _pendingDelete = null;
    const m = document.getElementById('cdm');
    if (m) {
      m.close();
    }
  }
  async function deleteProject(projectId, name) {
    setStatus('Deleting project…');
    try {
      const res = await fetch('/api/cloud/projects/' + encodeURIComponent(projectId) + '/delete', {
        method: 'POST',
        credentials: 'same-origin'
      });
      const data = await res.json().catch(function () {
        return {};
      });
      if (!res.ok || !data.ok) {
        setStatus((data && data.error) || 'Could not delete the project.', true);
        return;
      }
      notify('"' + (name || projectId) + '" deleted. You have 5 days to recover it.', 'ok', {
        label: 'Undo',
        fn: function () {
          restoreProject(projectId, name);
        }
      });
      setStatus('');
      loadList();
    } catch (e) {
      setStatus('Could not reach the cloud service.', true);
    }
  }
  async function restoreProject(projectId, name) {
    setStatus('Restoring project…');
    try {
      const res = await fetch('/api/cloud/projects/' + encodeURIComponent(projectId) + '/restore', {
        method: 'POST',
        credentials: 'same-origin'
      });
      const data = await res.json().catch(function () {
        return {};
      });
      if (!res.ok || !data.ok) {
        setStatus((data && data.error) || 'Could not restore the project.', true);
        return;
      }
      notify('"' + (name || projectId) + '" restored.', 'ok');
      setStatus('');
      loadList();
    } catch (e) {
      setStatus('Could not reach the cloud service.', true);
    }
  }

  // ---- 3-dot menu popover (LAUNCHER DELETE 2026-08-17) ----
  // One open menu at a time; clicking the card's 3-dot toggles it, any
  // click outside closes it, Escape closes menus + the confirm sheet.
  // projectId is [A-Za-z0-9_-] (sanitized server-side at create), so the
  // attribute selectors are safe without CSS.escape , same reasoning as
  // loadProject().
  function closeMenus() {
    const pops = document.querySelectorAll('.cd-menu-pop');
    for (let i = 0; i < pops.length; i++) {
      pops[i].hidden = true;
    }
    const btns = document.querySelectorAll('[data-cd-menu]');
    for (let i = 0; i < btns.length; i++) {
      btns[i].setAttribute('aria-expanded', 'false');
    }
  }
  function toggleMenu(projectId, btn) {
    const pop = document.querySelector('[data-cd-menu-pop="' + projectId + '"]');
    if (!pop) {
      return;
    }
    const wasOpen = !pop.hidden;
    closeMenus();
    if (!wasOpen) {
      pop.hidden = false;
      if (btn) {
        btn.setAttribute('aria-expanded', 'true');
      }
    }
  }

  function navigateCardMenu(event) {
    const button = event.target.closest('[data-cd-menu]');
    const menu = event.target.closest('.cd-menu-pop');
    if (button && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      if (button.getAttribute('aria-expanded') !== 'true') {
        toggleMenu(button.dataset.cdMenu, button);
      }
      const items = button.nextElementSibling.querySelectorAll('[role="menuitem"]');
      items[event.key === 'ArrowUp' ? items.length - 1 : 0].focus();
    } else if (menu) {
      moveMenuFocus(event, menu);
    }
  }

  function moveMenuFocus(event, menu) {
    const items = Array.from(menu.querySelectorAll('[role="menuitem"]'));
    const index = items.indexOf(event.target);
    const positions = {
      Home: 0,
      End: items.length - 1,
      ArrowDown: (index + 1) % items.length,
      ArrowUp: (index + items.length - 1) % items.length
    };
    if (event.key === 'Escape') {
      menu.previousElementSibling.focus();
    } else if (Object.hasOwn(positions, event.key)) {
      event.preventDefault();
      items[positions[event.key]].focus();
    }
  }

  document.addEventListener('keydown', navigateCardMenu);
  document.addEventListener('focusin', event => {
    if (
      event.relatedTarget?.closest?.('.cd-menu-pop, [data-cd-menu]') &&
      !event.target.closest('.cd-menu-pop, [data-cd-menu]')
    ) {
      closeMenus();
    }
  });

  // ---- toast (delegates to shared MMGR.Components.showToast from
  //      js/app/components.js, which loads before this file) ----
  function notify(msg, type, action) {
    var C = MMGR.Components;
    if (C && C.showToast) {
      // Map action.fn to action.onClick for the shared implementation
      var a = action ? { label: action.label, onClick: action.fn } : undefined;
      C.showToast(msg, type, a);
    }
  }

  // Shared projections always use their scoped cloud entry.
  function openDeviceId(projectId, data) {
    if (data.teamRole || (data.role && data.role !== 'owner')) {
      return projectId;
    }
    const records = JSON.parse(localStorage.getItem('mmgr_admin_projects') || '[]');
    return ownerDeviceId(projectId, records);
  }

  // The menu toggle takes priority over the card's load action.
  const cardActions = [
    ['data-cd-menu', (id, button) => toggleMenu(id, button)],
    [
      'data-cd-del',
      (id, button) => {
        button.closest('.cd-menu-pop')?.previousElementSibling?.focus();
        closeMenus();
        openDeleteConfirm(id, button.getAttribute('data-cd-del-name') || id);
      }
    ],
    [
      'data-cd-copy',
      id => {
        closeMenus();
        saveOfflineCopy(id);
      }
    ],
    [
      'data-cd-unpin',
      (id, button) => {
        closeMenus();
        unpinProject(id, !!button.getAttribute('data-cd-disc'));
      }
    ],
    ['data-cd-load', id => loadProject(id)]
  ];
  function handleCardClick(e) {
    for (const [key, action] of cardActions) {
      const button = e.target.closest('[' + key + ']');
      if (!button) {
        continue;
      }
      e.preventDefault();
      const id = button.getAttribute(key);
      if (id) {
        action(id, button);
      }
      return true;
    }
    return false;
  }
  document.addEventListener('click', function (e) {
    if (!e.target?.closest) {
      return;
    }
    if (e.target.closest('#' + CODE_BTN)) {
      e.preventDefault();
      codeEntryOpen();
      return;
    }
    if (handleCardClick(e)) {
      return;
    }
    if (e.target.closest('[data-cdm-confirm]')) {
      e.preventDefault();
      const p = _pendingDelete;
      if (p) {
        closeDeleteConfirm();
        deleteProject(p.id, p.name);
      }
      return;
    }
    if (e.target.closest('[data-cdm-close]')) {
      e.preventDefault();
      closeDeleteConfirm();
      return;
    }
    // Click outside any menu popover closes every open one.
    if (!e.target.closest('.cd-menu-pop') && !e.target.closest('[data-cd-menu]')) {
      closeMenus();
    }
    // Click on the #cdm backdrop closes the confirm sheet (same as #om).
    if (e.target.id === 'cdm') {
      closeDeleteConfirm();
    }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      closeMenus();
      if (document.getElementById('cdm')?.open) {
        closeDeleteConfirm();
      }
    }
    // HAVE A CODE?: Enter in the code box opens, like every other form here.
    if (e.key === 'Enter') {
      const t = e.target;
      if (t && t.id === CODE_IN) {
        e.preventDefault();
        codeEntryOpen();
      }
    }
  });
  // EVERY door into a signed-in state refreshes the list: a Google or email
  // sign-in (mmgr:google-signed-in) and the session restore, which only
  // broadcasts mmgr:user-changed.
  // ---- I-1 fix (2026-11-08): auto-claim held owner codes on sign-in ----
  // mmgr-cloud.js (loaded on project.html) owns the canonical autoClaimHeldProjects,
  // but the launcher (app.html) never loads that module - and "My Cloud Projects"
  // lives here. So the claim glue must also run on this page. On sign-in, scan any
  // owner code this device persisted (mmgr_cloud_code_<pid>) and re-key each
  // NULL-sub project onto the signed-in account via POST /claim, then the caller
  // refreshes the list. Mirrors mmgr-cloud.js autoClaimHeldProjects().
  function collectHeldOwnerCodes() {
    const out = [];
    try {
      const prefix = 'mmgr_cloud_code_';
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || k.indexOf(prefix) !== 0) {
          continue;
        }
        const code = localStorage.getItem(k);
        if (!code || code === 'session') {
          continue;
        }
        const pidv = k.slice(prefix.length);
        if (pidv) {
          out.push({ pid: pidv, code: code });
        }
      }
    } catch (e) {}
    return out;
  }

  async function autoClaimHeldProjects() {
    let signedIn = false;
    try {
      const me = await fetch('/api/auth/me', { credentials: 'same-origin' });
      const body = await me.json().catch(function () {
        return {};
      });
      signedIn = !!(body && body.ok);
    } catch (e) {
      /* offline / static host */
    }
    if (!signedIn) {
      return 0;
    }
    const held = collectHeldOwnerCodes();
    if (!held.length) {
      return 0;
    }
    let claimed = 0;
    for (const h of held) {
      try {
        const res = await fetch('/api/cloud/projects/' + encodeURIComponent(h.pid) + '/claim', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ownerCode: h.code })
        });
        const data = await res.json().catch(function () {
          return {};
        });
        if (res.ok && data && data.ok !== false) {
          claimed += 1;
        }
      } catch (e) {
        /* cloud unreachable; keep the code for the next sign-in */
      }
    }
    return claimed;
  }

  document.addEventListener('mmgr:google-signed-in', function () {
    // Claim any locally-held owner code first, then refresh so the freshly
    // linked project appears in My Cloud Projects without a manual reload.
    // The shared read cache covers the boot fetch when nothing was claimed.
    autoClaimHeldProjects().then(function (n) {
      return loadList(n > 0);
    });
  });
  // A project linked from the drawer is a new row on this list. Re-fetch on
  // the event so the launcher never shows the pre-link answer.
  document.addEventListener('mmgr:cloud-linked', function () {
    loadList(true);
  });
  document.addEventListener('mmgr:user-changed', function () {
    autoClaimHeldProjects().then(function (n) {
      return loadList(n > 0);
    });
  });
  // OWNER 2026-11-06 (a cloud project saved on another device did not show up):
  // the list was fetched ONCE at boot, so a tab that stayed open kept its first
  // answer forever - empty if it was opened before signing in, stale if the
  // project was saved elsewhere since. Re-fetch when the tab comes back to the
  // foreground and when the page is restored from the back/forward cache, which
  // is the moment a person looks for work they did on another device.
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') {
      loadList();
    }
  });
  window.addEventListener('pageshow', function (e) {
    if (e && e.persisted) {
      loadList();
    }
  });
  document.addEventListener('mmgr:google-signed-out', function () {
    const dash = $(DASH);
    if (dash) {
      dash.hidden = true;
    }
    const rl = $(RAIL_CLOUD);
    if (rl) {
      rl.innerHTML = '<div class="db-sub-empty">Sign in to see your cloud projects.</div>';
    }
    // Signing out is the one failure this cache must never outlive: the next
    // person on the device must not see the previous account's project names.
    dropCache();
    // SIGN-OUT RETRACTS THE PLAN BAR (owner report 2026-10-04): the plan
    // belongs to the ACCOUNT, not the browser, so signing out must not leave
    // "Premium" for the next person on the device. js/mmgr-billing-manage.js
    // owns that control and hides it on mmgr:google-signed-out; the plan pills
    // the header mounts are cleared by the auth module's own sign-out path.
  });

  // ---- PROJECTS CAROUSEL (owner 2026-08-16) -----------------------------
  // The launcher #grid is paged: up to PG_PER_PAGE cards per page with
  // prev/next + a counter, so a 9-project wall reads 1-2-3-4 -> next ->
  // 5-6-7-8 -> next -> 9 instead of a grid you count. Cards STAY in the DOM
  // (the qa harnesses query .pcard) , hidden pages get .pg-off. The pager
  // (#pg-nav) lives OUTSIDE #grid so renderCards() innerHTML wipes can't
  // orphan it; a MutationObserver re-paginates after every render (boot,
  // reseed, admin import). Zero dependencies; never throws.
  const PG_PER_PAGE = 4;
  let pgCurrent = 0;

  function buildDots(pages) {
    const dotsEl = document.getElementById('pg-dots');
    if (!dotsEl || dotsEl.children.length === pages) {
      return;
    }
    let html = '';
    for (let p = 0; p < pages; p++) {
      html +=
        '<button type="button" class="pg-dot" data-pg="' +
        p +
        '" aria-label="Go to page ' +
        (p + 1) +
        '" aria-pressed="' +
        (p === pgCurrent ? 'true' : 'false') +
        '"></button>';
    }
    dotsEl.innerHTML = html;
  }

  function paginateGrid() {
    const grid = document.getElementById('grid');
    if (!grid) {
      return;
    }
    const cards = Array.prototype.slice.call(grid.querySelectorAll('.pcard'));
    let nav = document.getElementById('pg-nav');
    if (cards.length <= PG_PER_PAGE) {
      cards.forEach(function (c) {
        c.classList.remove('pg-off');
      });
      if (nav) {
        nav.remove();
      }
      return;
    }
    const pages = Math.ceil(cards.length / PG_PER_PAGE);
    if (pgCurrent > pages - 1) {
      pgCurrent = pages - 1;
    }

    function showPage(i) {
      pgCurrent = i;
      cards.forEach(function (c, idx) {
        const on = Math.floor(idx / PG_PER_PAGE) === pgCurrent;
        c.classList.toggle('pg-off', !on);
        if (on) {
          c.classList.add('pg-on');
        } else {
          c.classList.remove('pg-on');
        }
      });
      const prev = document.getElementById('pg-prev');
      const next = document.getElementById('pg-next');
      const cnt = document.getElementById('pg-count');
      if (prev) {
        prev.disabled = pgCurrent === 0;
      }
      if (next) {
        next.disabled = pgCurrent === pages - 1;
      }
      if (cnt) {
        cnt.textContent = pgCurrent + 1 + ' of ' + pages;
      }
      const dots = document.querySelectorAll('.pg-dot');
      for (let d = 0; d < dots.length; d++) {
        dots[d].classList.toggle('is-on', d === pgCurrent);
      }
    }

    if (nav) {
      nav.remove();
    }
    function createPager() {
      nav = document.createElement('div');
      nav.id = 'pg-nav';
      nav.className = 'pg-nav';
      nav.setAttribute('aria-label', 'Project pages');
      nav.innerHTML =
        '<button type="button" class="pg-btn" id="pg-prev" aria-label="Previous projects"><svg class="ico" aria-hidden="true"><use href="css/mmgr-icons.svg#i-arrow-left"></use></svg> Prev</button>' +
        '<span class="pg-count" id="pg-count" role="status" aria-live="polite"></span>' +
        '<span class="pg-dots" id="pg-dots" role="group" aria-label="Project pages"></span>' +
        '<button type="button" class="pg-btn" id="pg-next" aria-label="Next projects">Next <svg class="ico" aria-hidden="true"><use href="css/mmgr-icons.svg#i-arrow-right"></use></svg></button>';
      grid.parentNode.insertBefore(nav, grid.nextSibling);
      document.getElementById('pg-prev').addEventListener('click', function () {
        if (pgCurrent > 0) {
          showPage(pgCurrent - 1);
        }
      });
      document.getElementById('pg-next').addEventListener('click', function () {
        if (pgCurrent < pages - 1) {
          showPage(pgCurrent + 1);
        }
      });
      document.getElementById('pg-dots').addEventListener('click', function (e) {
        const dot = e.target && e.target.closest ? e.target.closest('.pg-dot') : null;
        if (dot) {
          showPage(parseInt(dot.getAttribute('data-pg'), 10) || 0);
        }
      });
    }
    createPager();
    buildDots(pages);
    showPage(pgCurrent);
  }

  function initGridPager() {
    const controls = document.getElementById('project-tools');
    if (controls) {
      controls.addEventListener('project-order-change', function () {
        pgCurrent = 0;
      });
    }
    const grid = document.getElementById('grid');
    if (grid && window.MutationObserver) {
      new MutationObserver(function () {
        paginateGrid();
      }).observe(grid, { childList: true });
    }
    paginateGrid();
  }

  // ---- RECOVER DELETED PROJECTS (5-day grace) --------------------------
  // Owner-only tab showing soft-deleted cloud projects within the grace
  // period. RESTORE is a full undo (server + local). The endpoint filters
  // to the signed-in owner's sub and only returns rows deleted within
  // the last 5 days.
  var RECOVER_DASH = 'recover-dash';
  var RECOVER_LIST = 'recover-list';
  var RECOVER_STATUS = 'recover-status';

  function loadDeletedProjects() {
    var dash = document.getElementById(RECOVER_DASH);
    var list = document.getElementById(RECOVER_LIST);
    var status = document.getElementById(RECOVER_STATUS);
    if (!dash || !list) {
      return;
    }
    // Only show if signed in
    fetch('/api/auth/me', { credentials: 'same-origin' })
      .then(function (r) {
        return r.json();
      })
      .then(function (me) {
        if (!me || !me.ok || !me.user) {
          dash.hidden = true;
          return;
        }
        return fetch('/api/cloud/projects/deleted', { method: 'GET', credentials: 'same-origin' });
      })
      .then(function (res) {
        if (!res) {
          return;
        }
        if (!res.ok) {
          dash.hidden = true;
          return;
        }
        return res.json();
      })
      .then(function (data) {
        if (!data || !data.ok) {
          dash.hidden = true;
          return;
        }
        var deleted = data.deleted || [];
        if (!deleted.length) {
          dash.hidden = true;
          return;
        }
        dash.hidden = false;
        list.innerHTML = deleted
          .map(function (p) {
            var when = p.deletedAt ? fmtDate(p.deletedAt) : 'unknown';
            return (
              '<div class="cd-card" role="listitem">' +
              '<div class="cd-title">' +
              escapeHtml(p.label || p.projectId) +
              '</div>' +
              '<div class="cd-meta">' +
              escapeHtml(p.projectId || '') +
              '<br>Deleted ' +
              escapeHtml(when) +
              '</div>' +
              '<div class="cd-actions">' +
              '<button type="button" class="btn btn-g btn-s" data-cd-recover="' +
              escapeHtml(p.projectId) +
              '" data-cd-recover-name="' +
              escapeHtml(p.label || p.projectId) +
              '">Restore</button>' +
              '</div>' +
              '</div>'
            );
          })
          .join('');
        // Also populate the rail recover section
        var railRec = document.getElementById('rail-recover');
        if (railRec) {
          railRec.innerHTML = deleted
            .map(function (p) {
              return (
                '<button type="button" class="db-project" data-cd-recover="' +
                escapeHtml(p.projectId) +
                '" data-cd-recover-name="' +
                escapeHtml(p.label || p.projectId) +
                '" title="Restore ' +
                escapeHtml(p.label || p.projectId) +
                '">' +
                '<span class="db-project-ico"><svg class="ico" aria-hidden="true"><use href="css/mmgr-icons.svg#i-refresh"></use></svg></span>' +
                '<span class="db-project-name">' +
                escapeHtml(p.label || p.projectId) +
                '</span>' +
                '</button>'
              );
            })
            .join('');
        }
      })
      .catch(function () {
        dash.hidden = true;
      });
  }

  function recoverProject(projectId, name) {
    var status = document.getElementById(RECOVER_STATUS);
    if (status) {
      status.textContent = 'Restoring project...';
    }
    fetch('/api/cloud/projects/' + encodeURIComponent(projectId) + '/restore', {
      method: 'POST',
      credentials: 'same-origin'
    })
      .then(function (r) {
        return r.json();
      })
      .then(function (data) {
        if (!data || !data.ok) {
          if (status) {
            status.textContent = (data && data.error) || 'Could not restore the project.';
          }
          return;
        }
        notify('"' + (name || projectId) + '" restored successfully.', 'ok');
        if (status) {
          status.textContent = '';
        }
        loadDeletedProjects();
        loadList(); // refresh main cloud list too
      })
      .catch(function () {
        if (status) {
          status.textContent = 'Could not reach the cloud service.';
        }
      });
  }

  // ---- events for recover section ----
  document.addEventListener('click', function (e) {
    var rec = e.target && e.target.closest ? e.target.closest('[data-cd-recover]') : null;
    if (rec) {
      e.preventDefault();
      var id = rec.getAttribute('data-cd-recover');
      var name = rec.getAttribute('data-cd-recover-name') || id;
      recoverProject(id, name);
      return;
    }
  });

  // The cloud ID can differ after a name collision or a local ID migration.
  // Only a verified owner load may follow a device alias. Never match titles.
  function unlinkedLocal(row, id) {
    if (!row || row.cloudId || row.cloudOwnerCode || localStorage.getItem('mmgr_cloud_id_' + id)) {
      return false;
    }
    if (localStorage.getItem('mmgr_cloud_code_' + id)) {
      return false;
    }
    const bond = JSON.parse(localStorage.getItem('mmgr_cloud_bond_' + id) || 'null');
    return bond?.cloudProjectId !== id && !!localStorage.getItem('mmgr_state_' + id);
  }
  function ownerDeviceId(projectId, records) {
    const matches = records.filter(row => {
      if (!row?.id) {
        return false;
      }
      const alias = localStorage.getItem('mmgr_cloud_id_' + row.id);
      return (alias || row.cloudId || row.id) === projectId;
    });
    const deviceId = matches[0]?.id || projectId;
    const mapped = localStorage.getItem('mmgr_cloud_id_' + deviceId);
    if (
      matches.length > 1 ||
      (mapped && mapped !== projectId) ||
      records.some(row => row?.id === deviceId && row.cloudId && row.cloudId !== projectId)
    ) {
      throw new Error('Ambiguous device link');
    }
    if (unlinkedLocal(matches[0], deviceId)) {
      throw new Error('Unlinked local copy');
    }
    return deviceId;
  }
  // Boot: render once the session state is known. restoreSession() in
  // mmgr-google-auth.js is async; probe /api/auth/me ourselves , if a
  // session exists the list loads, otherwise the section stays hidden and
  // the sign-in event will reveal it.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      loadList();
      initGridPager();
      loadDeletedProjects();
    });
  } else {
    loadList();
    initGridPager();
    loadDeletedProjects();
  }
})();
// Keep the hit target in reach. Event delegation also covers a late empty state.
(function () {
  const motion = matchMedia(
    '(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)'
  );
  let active;
  function reset() {
    if (active) {
      active.style.translate = '';
    }
    active = null;
  }
  document.addEventListener(
    'pointermove',
    function (e) {
      if (
        !motion.matches ||
        e.pointerType !== 'mouse' ||
        document.documentElement.dataset.perf === 'on'
      ) {
        reset();
        return;
      }
      const next = Array.from(document.querySelectorAll('.db-new-project, .first-project')).find(
        button => {
          const box = button.getBoundingClientRect();
          return (
            box.width &&
            e.clientX >= box.left - 36 &&
            e.clientX <= box.right + 36 &&
            e.clientY >= box.top - 36 &&
            e.clientY <= box.bottom + 36
          );
        }
      );
      if (next !== active) {
        reset();
      }
      if (!next) {
        return;
      }
      active = next;
      const r = next.getBoundingClientRect();
      next.style.translate =
        (e.clientX - r.left - r.width / 2) * 0.055 +
        'px ' +
        (e.clientY - r.top - r.height / 2) * 0.1 +
        'px';
    },
    { passive: true }
  );
  document.addEventListener('pointerleave', reset);
  window.addEventListener('blur', reset);
})();
