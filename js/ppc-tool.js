/* ============================================================
   PPC AND GOJEP APPLICANT TOOL - CLIENT
   ------------------------------------------------------------
   Renders the intake wizard, the phase checklist, the printable
   summary and the help request. Phase copy is never written here:
   it is read from the JSON block rendered by src/ppc/pages.js.

   Storage: localStorage, one versioned key. The same state is
   posted to /api/ppc/applicants so the operator can open the file
   when the applicant asks for help. A bearer secret issued by the
   server is the only credential; it never leaves this device
   except to that same endpoint.
   ============================================================ */

(function () {
  'use strict';

  var STORAGE_KEY = 'mmgr.ppc.v1';
  var view = document.body.getAttribute('data-ppc-view');
  var contentEl = document.getElementById('ppc-content');
  var content = contentEl ? JSON.parse(contentEl.textContent) : null;
  var state = null;
  var syncTimer = null;
  var syncBusy = false;
  var helpPhaseId = null;
  var helpStartedAt = 0;
  var lastFocus = null;

  function $(id) {
    return document.getElementById(id);
  }

  function esc(value) {
    return String(value === undefined || value === null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function live(message) {
    var el = $('ppc-live');
    if (el) {
      el.textContent = message || '';
    }
  }

  /* ---------- content helpers ---------- */

  function trackInfo(trackId) {
    return content.tracks[trackId] || null;
  }

  function phasesFor(trackId, gradeId) {
    var t = trackInfo(trackId);
    if (!t) {
      return [];
    }
    if (t.variants) {
      return t.variants[gradeId] || t.variants['4'] || [];
    }
    return t.phases || [];
  }

  function currentPhases() {
    return phasesFor(state.track, state.grade);
  }

  function itemDone(item) {
    return !!(state.checked && state.checked[item.id]);
  }

  function phaseRequiredItems(phase) {
    return phase.items.filter(function (item) {
      return item.requirement !== 'conditional';
    });
  }

  function phaseIsDone(phase) {
    var items = phaseRequiredItems(phase);
    return items.length > 0 && items.every(itemDone);
  }

  function phaseCount(phase) {
    var items = phaseRequiredItems(phase);
    return {
      total: items.length,
      done: items.filter(itemDone).length
    };
  }

  function progressNow() {
    var phases = currentPhases();
    var total = 0;
    var done = 0;
    var phasesDone = 0;
    phases.forEach(function (phase) {
      var items = phaseRequiredItems(phase);
      total += items.length;
      var checked = items.filter(itemDone).length;
      done += checked;
      if (items.length && checked === items.length) {
        phasesDone += 1;
      }
    });
    return {
      total: total,
      done: done,
      phasesDone: phasesDone,
      phasesTotal: phases.length,
      percent: total ? Math.round((done / total) * 100) : 0
    };
  }

  function firstOpenPhase() {
    var phases = currentPhases();
    for (var i = 0; i < phases.length; i += 1) {
      if (!phaseIsDone(phases[i])) {
        return phases[i].id;
      }
    }
    return null;
  }

  function phaseNumber(phaseId) {
    var phases = currentPhases();
    for (var i = 0; i < phases.length; i += 1) {
      if (phases[i].id === phaseId) {
        return phases[i].order;
      }
    }
    return 0;
  }

  function findItem(itemId) {
    var phases = currentPhases();
    for (var i = 0; i < phases.length; i += 1) {
      for (var j = 0; j < phases[i].items.length; j += 1) {
        if (phases[i].items[j].id === itemId) {
          return { phase: phases[i], item: phases[i].items[j] };
        }
      }
    }
    return null;
  }

  /* ---------- storage ---------- */

  function loadState() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        return null;
      }
      var saved = JSON.parse(raw);
      if (!saved || !saved.track || !content.tracks[saved.track]) {
        return null;
      }
      saved.checked = saved.checked && typeof saved.checked === 'object' ? saved.checked : {};
      saved.overrides =
        saved.overrides && typeof saved.overrides === 'object' ? saved.overrides : {};
      saved.holdings = saved.holdings && typeof saved.holdings === 'object' ? saved.holdings : {};
      saved.holdingsMeta =
        saved.holdingsMeta && typeof saved.holdingsMeta === 'object' ? saved.holdingsMeta : {};
      saved.startup = saved.startup !== false;
      saved.grade = saved.track === 'D' ? saved.grade || '4' : null;
      saved.lastEventId = Number(saved.lastEventId) || 0;
      return saved;
    } catch (e) {
      return null;
    }
  }

  function persist() {
    if (!state) {
      return;
    }
    state.updatedAt = new Date().toISOString();
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      /* Private mode or a full quota: the checklist still works in memory. */
    }
  }

  function clearStored() {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch (e) {
      /* Nothing to clear. */
    }
  }

  function ensureSecret() {
    if (state.secret) {
      return state.secret;
    }
    // The secret is the only credential for this applicant's record, so it
    // must come from the platform CSPRNG. Without one the plan stays local
    // and nothing is synced: a guessable secret would expose the file.
    if (!window.crypto || !window.crypto.getRandomValues) {
      return '';
    }
    var bytes = new Uint8Array(24);
    window.crypto.getRandomValues(bytes);
    state.secret = Array.prototype.map
      .call(bytes, function (b) {
        return b.toString(16).padStart(2, '0');
      })
      .join('');
    return state.secret;
  }

  /* ---------- api ---------- */

  function api(path, options) {
    var opts = options || {};
    var headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    return fetch(path, {
      method: opts.method || 'GET',
      credentials: 'same-origin',
      headers: headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined
    }).then(function (res) {
      return res
        .json()
        .catch(function () {
          return {};
        })
        .then(function (data) {
          return { ok: res.ok, status: res.status, data: data };
        });
    });
  }

  function setSync(message, kind) {
    var el = $('ppc-sync');
    if (!el) {
      return;
    }
    el.textContent = message;
    if (kind) {
      el.setAttribute('data-kind', kind);
    } else {
      el.removeAttribute('data-kind');
    }
  }

  function syncPayload() {
    return {
      id: state.applicantId || undefined,
      name: state.displayName,
      track: state.track,
      grade: state.grade,
      startup: state.startup,
      holdings: state.holdings,
      holdingsMeta: state.holdingsMeta,
      state: {
        checked: state.checked,
        overrides: state.overrides,
        openPhase: state.openPhase,
        startedAt: state.startedAt,
        contentVersion: content.version,
        lastEventId: state.lastEventId
      }
    };
  }

  function syncNow() {
    if (!state || !state.displayName || syncBusy) {
      return Promise.resolve();
    }
    if (!state.applicantId && !ensureSecret()) {
      setSync(
        'Saved on this device. This browser cannot create the code for operator help.',
        'err'
      );
      return Promise.resolve();
    }
    syncBusy = true;
    setSync('Saving for operator help...', '');
    var payload = syncPayload();
    var headers = { 'X-PPC-Secret': state.secret };
    return api('/api/ppc/applicants', { method: 'POST', headers: headers, body: payload })
      .then(function (result) {
        if (!result.ok && result.status === 404 && state.applicantId) {
          // The record is gone. Recreate it under the same secret.
          state.applicantId = null;
          state.shortCode = '';
          return api('/api/ppc/applicants', {
            method: 'POST',
            headers: headers,
            body: syncPayload()
          });
        }
        return result;
      })
      .then(function (result) {
        syncBusy = false;
        if (!result || !result.ok) {
          setSync(
            'Saved on this device. Operator sync did not complete, so help requests will use the copy option.',
            'err'
          );
          return;
        }
        if (result.data.id) {
          state.applicantId = result.data.id;
        }
        if (result.data.shortCode) {
          state.shortCode = result.data.shortCode;
        }
        persist();
        renderStrip();
        setSync(
          'Saved on this device and synced for operator help. Give your short code when you ask.',
          'ok'
        );
      })
      .catch(function () {
        syncBusy = false;
        setSync(
          'Saved on this device. No connection, so operator sync will retry when you are back online.',
          'err'
        );
      });
  }

  function syncSoon() {
    if (syncTimer) {
      window.clearTimeout(syncTimer);
    }
    setSync('Saved on this device. Syncing...', '');
    syncTimer = window.setTimeout(function () {
      syncTimer = null;
      syncNow();
    }, 2000);
  }

  function pullCorrections() {
    if (!state.applicantId || !state.secret) {
      return Promise.resolve();
    }
    return api(
      '/api/ppc/self/' +
        encodeURIComponent(state.applicantId) +
        '?since=' +
        (state.lastEventId || 0),
      {
        headers: { 'X-PPC-Secret': state.secret }
      }
    )
      .then(function (result) {
        if (!result.ok) {
          if (result.status === 404) {
            state.applicantId = null;
            state.shortCode = '';
            persist();
            syncNow();
          }
          return;
        }
        var data = result.data;
        var corrections = data.corrections || [];
        if (!corrections.length) {
          state.lastEventId = data.lastEventId || state.lastEventId;
          persist();
          return;
        }
        var notices = [];
        corrections.forEach(function (event) {
          if (event.type === 'item_checked' || event.type === 'item_unchecked') {
            var found = findItem(event.itemId);
            if (!found) {
              return;
            }
            if (event.type === 'item_checked') {
              state.checked[event.itemId] = true;
              delete state.overrides[event.itemId];
            } else {
              delete state.checked[event.itemId];
              state.overrides[event.itemId] = true;
            }
            notices.push(
              'Garfield ' +
                (event.type === 'item_checked' ? 'ticked' : 'unticked') +
                ' "' +
                found.item.title +
                '"' +
                (event.detail && event.detail.reason ? '. Reason: ' + event.detail.reason : '.')
            );
          } else if (event.type === 'grade_changed' || event.type === 'track_changed') {
            var to = (event.detail && event.detail.to) || {};
            if (to.track && content.tracks[to.track]) {
              state.track = to.track;
            }
            if (state.track === 'D' && to.grade) {
              state.grade = to.grade;
            }
            notices.push(
              'Garfield changed your ' +
                (event.type === 'track_changed' ? 'path' : 'grade') +
                ' to ' +
                (state.track === 'D'
                  ? 'Grade ' + state.grade
                  : (trackInfo(state.track) || {}).short || state.track) +
                (event.detail && event.detail.reason ? '. Reason: ' + event.detail.reason : '.')
            );
          }
        });
        state.lastEventId = data.lastEventId || state.lastEventId;
        persist();
        renderPlan();
        if (notices.length) {
          showNotice('Change from the operator', notices.join(' '));
        }
      })
      .catch(function () {
        /* Offline: the local copy is still the working copy. */
      });
  }

  /* ---------- intake ---------- */

  function needValue() {
    var el = document.querySelector('input[name="need"]:checked');
    return el ? el.value : '';
  }

  function startupValue() {
    var el = document.querySelector('input[name="startup"]:checked');
    return el ? el.value === 'yes' : true;
  }

  function setStep(step) {
    var steps = document.querySelectorAll('.ppc-step');
    Array.prototype.forEach.call(steps, function (el) {
      el.hidden = Number(el.getAttribute('data-step')) !== step;
    });
    var order = intakeOrder();
    var index = order.indexOf(step) + 1;
    var label = $('ppc-step-label');
    if (label) {
      label.textContent = 'Step ' + index + ' of ' + order.length;
    }
    var main = $('ppc-intake');
    if (main && main.scrollIntoView) {
      var reduce =
        window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      main.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
    }
  }

  function intakeOrder() {
    var need = needValue();
    return need === 'A' || need === 'B' ? [1, 3] : [1, 2, 3];
  }

  function setIntakeError(message) {
    var el = $('ppc-intake-error');
    if (el) {
      el.textContent = message || '';
    }
    if (message) {
      live(message);
    }
  }

  function refreshStepTwo() {
    var need = needValue();
    var works = document.querySelector('[data-works-only]');
    var startup = document.querySelector('[data-startup-only]');
    var grade = $('ppc-grade');
    if (works) {
      works.hidden = need !== 'D';
    }
    if (startup) {
      startup.hidden = !(need === 'C' || need === 'D' || need === 'E');
    }
    if (grade) {
      var chooser = $('ppc-chooser');
      if (chooser) {
        chooser.hidden = !(need === 'D' && !grade.value);
      }
    }
  }

  function recommendGrade() {
    var largest = ($('ppc-largest') || {}).value || '';
    var staff = ($('ppc-staff') || {}).value || '';
    if (!largest && !staff) {
      return '';
    }
    if (staff === 'none') {
      return '5';
    }
    if (largest === '100') {
      return staff === 'full' ? '1' : '2';
    }
    if (largest === '20') {
      return staff === 'full' ? '2' : '3';
    }
    if (largest === '5') {
      return '3';
    }
    if (largest === '0') {
      return staff === 'full' ? '4' : '5';
    }
    return '4';
  }

  function refreshRecommendation() {
    var out = $('ppc-recommend');
    var use = $('ppc-use-recommend');
    var grade = recommendGrade();
    if (!grade) {
      if (out) {
        out.textContent = '';
      }
      if (use) {
        use.hidden = true;
      }
      return;
    }
    if (out) {
      out.textContent =
        'Recommended: Grade ' +
        grade +
        '. You can still choose another grade, but PPC will assess you against the evidence you submit.';
    }
    if (use) {
      use.hidden = false;
      use.setAttribute('data-grade', grade);
    }
  }

  function refreshExpiry() {
    var tcc = document.querySelector('input[name="holding"][value="tcc"]');
    var wrap = $('ppc-expiry-wrap');
    if (wrap) {
      wrap.hidden = !(tcc && tcc.checked);
    }
  }

  function prefillIntake() {
    if (!state) {
      return;
    }
    var name = $('ppc-name');
    if (name) {
      name.value = state.displayName || '';
    }
    var need = document.querySelector('input[name="need"][value="' + state.track + '"]');
    if (need) {
      need.checked = true;
    }
    var grade = $('ppc-grade');
    if (grade && state.grade) {
      grade.value = state.grade;
    }
    var startup = document.querySelector(
      'input[name="startup"][value="' + (state.startup ? 'yes' : 'no') + '"]'
    );
    if (startup) {
      startup.checked = true;
    }
    Array.prototype.forEach.call(document.querySelectorAll('input[name="holding"]'), function (el) {
      el.checked = !!state.holdings[el.value];
    });
    var expiry = $('ppc-expiry');
    if (expiry) {
      expiry.value = (state.holdingsMeta && state.holdingsMeta.tccExpiry) || '';
    }
    refreshStepTwo();
    refreshExpiry();
  }

  function applyHoldings(nextState) {
    phasesFor(nextState.track, nextState.grade).forEach(function (phase) {
      phase.items.forEach(function (item) {
        if (!item.satisfiedBy || !nextState.holdings[item.satisfiedBy]) {
          return;
        }
        if (nextState.overrides[item.id]) {
          return;
        }
        nextState.checked[item.id] = true;
      });
    });
  }

  function buildPlan() {
    var nameEl = $('ppc-name');
    var name = nameEl ? nameEl.value.trim() : '';
    var need = needValue();
    if (name.length < 2) {
      setIntakeError('Enter your name or business name.');
      setStep(1);
      if (nameEl) {
        nameEl.focus();
      }
      return;
    }
    if (!need) {
      setIntakeError('Choose what you need first.');
      setStep(1);
      return;
    }
    var grade = null;
    if (need === 'D') {
      var gradeEl = $('ppc-grade');
      grade = gradeEl && gradeEl.value ? gradeEl.value : recommendGrade();
      if (!grade) {
        setIntakeError('Choose a grade, or answer the two questions and use the recommendation.');
        setStep(2);
        return;
      }
    }
    var startup = startupValue();
    var holdings = {};
    Array.prototype.forEach.call(document.querySelectorAll('input[name="holding"]'), function (el) {
      holdings[el.value] = !!el.checked;
    });
    var holdingsMeta = {};
    var expiry = $('ppc-expiry');
    if (holdings.tcc && expiry && expiry.value) {
      holdingsMeta.tccExpiry = expiry.value;
    }

    var previousTrack = state && state.displayName ? state.track : null;
    if (previousTrack && previousTrack !== need) {
      var ok = window.confirm(
        'Changing the path replaces the phase list. Items on the new path that you already completed stay completed. Continue?'
      );
      if (!ok) {
        return;
      }
    }

    var next = {
      applicantId: state && state.applicantId ? state.applicantId : '',
      secret: state && state.secret ? state.secret : '',
      shortCode: state && state.shortCode ? state.shortCode : '',
      displayName: name,
      track: need,
      grade: grade,
      startup: startup,
      holdings: holdings,
      holdingsMeta: holdingsMeta,
      checked: {},
      overrides: {},
      openPhase: null,
      startedAt: state && state.startedAt ? state.startedAt : new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      contentVersion: content.version,
      lastEventId: state ? state.lastEventId || 0 : 0
    };

    // Preserve ticks that still exist on the new phase list. A path change
    // keeps the shared GOJEP and statutory items, which is the point.
    if (state && state.checked) {
      var allowed = {};
      phasesFor(next.track, next.grade).forEach(function (phase) {
        phase.items.forEach(function (item) {
          allowed[item.id] = true;
        });
      });
      Object.keys(state.checked).forEach(function (id) {
        if (allowed[id] && state.checked[id]) {
          next.checked[id] = true;
        }
      });
      if (state.overrides) {
        Object.keys(state.overrides).forEach(function (id) {
          if (allowed[id] && state.overrides[id]) {
            next.overrides[id] = true;
          }
        });
      }
    }

    applyHoldings(next);
    state = next;
    state.openPhase = firstOpenPhase();
    persist();
    setIntakeError('');
    showPlan();
    syncNow();
    live('Your plan is ready.');
  }

  /* ---------- plan rendering ---------- */

  function showIntake() {
    var intake = $('ppc-intake');
    var plan = $('ppc-plan');
    if (intake) {
      intake.hidden = false;
    }
    if (plan) {
      plan.hidden = true;
    }
    var title = $('ppc-intake-title');
    if (title) {
      title.textContent = state && state.displayName ? 'Edit my answers' : 'Build my plan';
    }
    var build = $('ppc-build');
    if (build) {
      build.innerHTML = state && state.displayName ? 'Rebuild my plan' : 'Build my plan';
    }
    prefillIntake();
    setStep(1);
    refreshStepTwo();
  }

  function showPlan() {
    var intake = $('ppc-intake');
    var plan = $('ppc-plan');
    if (intake) {
      intake.hidden = true;
    }
    if (plan) {
      plan.hidden = false;
    }
    renderPlan();
    if (state && state.applicantId) {
      setSync('Synced for operator help. Give your short code when you ask.', 'ok');
      pullCorrections();
    } else if (state && state.displayName) {
      syncNow();
    }
  }

  function renderStrip() {
    var strip = $('ppc-strip');
    if (!strip || !state) {
      return;
    }
    var t = trackInfo(state.track);
    var phases = currentPhases();
    var current = firstOpenPhase();
    var currentNumber = current ? phaseNumber(current) : phases.length;
    var currentPhase = current
      ? phases.filter(function (p) {
          return p.id === current;
        })[0]
      : null;
    var progress = progressNow();
    var codeBlock = state.shortCode
      ? '<div class="ppc-code-row"><span class="ppc-code">' +
        esc(state.shortCode) +
        '</span><button type="button" class="ppc-copy" data-copy-code="' +
        esc(state.shortCode) +
        '">Copy</button><span class="ppc-code-hint">Give this code when you ask for help.</span></div>'
      : '<span class="ppc-code-hint">A short code is issued when the plan syncs. It is not required to keep working.</span>';

    strip.innerHTML =
      '<div class="ppc-strip-item"><span class="ppc-strip-k">Name</span><span class="ppc-strip-v">' +
      esc(state.displayName) +
      '</span></div>' +
      '<div class="ppc-strip-item"><span class="ppc-strip-k">Path</span><span class="ppc-strip-v">' +
      esc(t ? t.short : state.track) +
      (state.track === 'D' ? ' Grade ' + esc(state.grade) : '') +
      '</span></div>' +
      '<div class="ppc-strip-item"><span class="ppc-strip-k">Phase</span><span class="ppc-strip-v">' +
      esc(current ? currentNumber + ' of ' + phases.length : 'All complete') +
      '</span></div>' +
      '<div class="ppc-strip-item"><span class="ppc-strip-k">Progress</span><span class="ppc-strip-v">' +
      esc(progress.percent + '%') +
      '</span></div>' +
      '<div class="ppc-strip-item"><span class="ppc-strip-k">Current step</span><span class="ppc-strip-v">' +
      esc(currentPhase ? currentPhase.title : 'Plan complete') +
      '</span></div>' +
      '<div class="ppc-strip-item"><span class="ppc-strip-k">Short code</span>' +
      codeBlock +
      '</div>' +
      (state.holdingsMeta && state.holdingsMeta.tccExpiry
        ? '<div class="ppc-strip-item"><span class="ppc-strip-k">TCC expiry</span><span class="ppc-strip-v">' +
          esc(state.holdingsMeta.tccExpiry) +
          '</span></div>'
        : '');
  }

  function renderPlan() {
    if (!state) {
      return;
    }
    renderStrip();
    renderPhases();
    renderProgress();
    renderComplete();
    renderContentNotice();
  }

  function renderPhases() {
    var host = $('ppc-phases');
    if (!host) {
      return;
    }
    var phases = currentPhases();
    // One bar open at a time. undefined means nothing has been chosen yet, so
    // the current step opens; null means the applicant closed every bar and
    // that choice is kept across reloads. A saved id that is not in this plan
    // (a track or grade change) falls back to the current step.
    var openId =
      state.openPhase === null ||
      phases.some(function (p) {
        return p.id === state.openPhase;
      })
        ? state.openPhase
        : firstOpenPhase();
    host.innerHTML =
      (state.hintDismissed
        ? ''
        : '<p class="ppc-plan-hint">Tap a phase to open it. One stays open at a time.</p>') +
      phases
        .map(function (phase, index) {
          var done = phaseIsDone(phase);
          var isOpen = openId === phase.id;
          var current = !done && firstOpenPhase() === phase.id;
          var bodyId = 'ppc-body-' + phase.id.replace(/[^a-z0-9]+/gi, '-');
          var count = phaseCount(phase);
          // A compact done/total on the right keeps the count visible when the
          // bar is closed without lengthening the subtitle. The word pill was
          // removed: on a 360px phone it squeezed the title into three lines.
          var meta = count.total ? count.done + '/' + count.total : '';
          var num = done
            ? '<svg class="ppc-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>'
            : esc(String(phase.order));
          var rules = phase.rulesTable
            ? '<details class="ppc-rules-wrap"><summary><span>Key rules at a glance</span><span class="ppc-chev" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></span></summary><div class="ppc-table-wrap"><table class="ppc-rules"><caption class="ppc-sr">' +
              esc(phase.title) +
              ' rules</caption><thead><tr>' +
              phase.rulesTable.headers
                .map(function (h) {
                  return '<th scope="col">' + esc(h) + '</th>';
                })
                .join('') +
              '</tr></thead><tbody>' +
              phase.rulesTable.rows
                .map(function (row) {
                  return (
                    '<tr>' +
                    row
                      .map(function (cell, cellIndex) {
                        return (
                          '<td data-label="' +
                          esc(phase.rulesTable.headers[cellIndex] || '') +
                          '">' +
                          esc(cell) +
                          '</td>'
                        );
                      })
                      .join('') +
                    '</tr>'
                  );
                })
                .join('') +
              '</tbody></table></div></details>'
            : '';
          var items = phase.items
            .map(function (item) {
              var checked = itemDone(item);
              var auto =
                checked &&
                item.satisfiedBy &&
                state.holdings[item.satisfiedBy] &&
                !state.overrides[item.id];
              var tags = (item.tags || [])
                .map(function (tag, index) {
                  return (
                    '<span class="ppc-tag' +
                    (index === 0 ? ' is-warn' : '') +
                    '">' +
                    esc(tag) +
                    '</span>'
                  );
                })
                .join('');
              var condition = item.condition
                ? '<span class="ppc-hint">' + esc(item.condition) + '</span>'
                : '';
              var autoBadge = auto
                ? '<span class="ppc-auto">You said you already have this</span>'
                : '';
              var inputId = 'ppc-item-' + item.id;
              // The label wraps the title and the description so a thumb can
              // tap anywhere in the row, not just the words of the title.
              return (
                '<li class="ppc-item' +
                (checked ? ' is-checked' : '') +
                '"><input type="checkbox" id="' +
                esc(inputId) +
                '" data-item="' +
                esc(item.id) +
                '"' +
                (checked ? ' checked' : '') +
                '><div class="ppc-item-body"><label class="ppc-item-label" for="' +
                esc(inputId) +
                '"><span class="ppc-item-title">' +
                esc(item.title) +
                '</span><span class="ppc-item-desc">' +
                esc(item.description) +
                '</span>' +
                condition +
                '</label>' +
                (tags ? '<div class="ppc-tags">' + tags + '</div>' : '') +
                autoBadge +
                '</div></li>'
              );
            })
            .join('');
          // The next phase that still has work, not simply the next in order:
          // a pre-marked phase can already be complete.
          var next = null;
          for (var n = index + 1; n < phases.length; n += 1) {
            if (!phaseIsDone(phases[n])) {
              next = phases[n];
              break;
            }
          }
          var nextBtn =
            done && next
              ? '<button type="button" class="ppc-btn ppc-btn-primary ppc-btn-small ppc-next" data-next="' +
                esc(next.id) +
                '">Continue to phase ' +
                esc(String(next.order)) +
                '</button>'
              : '';
          return (
            '<article class="ppc-phase' +
            (done ? ' is-done' : '') +
            (current ? ' is-current' : '') +
            (isOpen ? ' is-open' : '') +
            '" data-phase="' +
            esc(phase.id) +
            '">' +
            '<h3><button type="button" class="ppc-phase-head" data-toggle="' +
            esc(phase.id) +
            '" aria-expanded="' +
            (isOpen ? 'true' : 'false') +
            '" aria-controls="' +
            esc(bodyId) +
            '"><span class="ppc-phase-num">' +
            num +
            '</span><span class="ppc-phase-head-text"><span class="ppc-phase-title">Phase ' +
            esc(phase.order) +
            ': ' +
            esc(phase.title) +
            (done ? '<span class="ppc-sr">, complete</span>' : '') +
            (current ? '<span class="ppc-sr">, current step</span>' : '') +
            '</span><span class="ppc-phase-sub">' +
            esc(phase.subtitle) +
            '</span></span>' +
            (meta ? '<span class="ppc-phase-meta">' + esc(meta) + '</span>' : '') +
            '<span class="ppc-chev" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></span>' +
            '</button></h3>' +
            '<div class="ppc-phase-body" id="' +
            esc(bodyId) +
            '"' +
            (isOpen ? '' : ' hidden') +
            '>' +
            '<div class="ppc-plain"><strong>In plain English</strong>' +
            esc(phase.plainEnglish) +
            '</div>' +
            rules +
            '<ul class="ppc-items">' +
            items +
            '</ul>' +
            '<div class="ppc-after"><strong>After this phase</strong>' +
            esc(phase.afterNote) +
            '</div>' +
            '<div class="ppc-phase-foot"><button type="button" class="ppc-help-btn" data-help="' +
            esc(phase.id) +
            '">Ask for help with this step</button>' +
            nextBtn +
            '</div>' +
            '</div></article>'
          );
        })
        .join('');
  }

  function renderProgress() {
    var progress = progressNow();
    var text = $('ppc-progress-text');
    if (text) {
      text.textContent =
        progress.phasesDone +
        ' of ' +
        progress.phasesTotal +
        ' phases complete, ' +
        progress.done +
        ' of ' +
        progress.total +
        ' items (' +
        progress.percent +
        '%)';
    }
    var track = $('ppc-progress-track');
    if (track) {
      track.setAttribute('aria-valuenow', String(progress.percent));
    }
    var fill = $('ppc-progress-fill');
    if (fill) {
      fill.style.width = progress.percent + '%';
    }
  }

  function renderComplete() {
    var banner = $('ppc-complete');
    var copy = $('ppc-complete-copy');
    if (!banner || !copy) {
      return;
    }
    var done = progressNow().phasesDone === progressNow().phasesTotal;
    banner.hidden = !done;
    if (done) {
      var t = trackInfo(state.track);
      copy.textContent = t ? t.completion : '';
    }
  }

  function renderContentNotice() {
    var host = $('ppc-notice');
    if (!host) {
      return;
    }
    var messages = [];
    if (state.contentVersion && state.contentVersion !== content.version) {
      messages.push(
        'This tool was updated since you started. Your progress is kept. Check the phases for items you have not seen.'
      );
    }
    if (!messages.length) {
      host.innerHTML = '';
      return;
    }
    host.innerHTML =
      '<div class="ppc-notice"><div><strong>Updated content</strong>' +
      esc(messages.join(' ')) +
      '</div></div>';
  }

  function showNotice(title, body) {
    var host = $('ppc-notice');
    if (!host) {
      return;
    }
    host.innerHTML =
      '<div class="ppc-notice"><div><strong>' +
      esc(title) +
      '</strong>' +
      esc(body) +
      '</div></div>';
  }

  /* ---------- summary ---------- */

  function summaryText() {
    if (!state) {
      return '';
    }
    var t = trackInfo(state.track);
    var phases = currentPhases();
    var progress = progressNow();
    var lines = [];
    lines.push('PPC and GOJEP plan');
    lines.push('Name: ' + state.displayName);
    lines.push('Short code: ' + (state.shortCode || 'not synced'));
    lines.push(
      'Path: ' + (t ? t.label : state.track) + (state.track === 'D' ? ' Grade ' + state.grade : '')
    );
    lines.push(
      'Progress: ' +
        progress.phasesDone +
        ' of ' +
        progress.phasesTotal +
        ' phases, ' +
        progress.percent +
        '%'
    );
    lines.push('Updated: ' + new Date(state.updatedAt).toLocaleString());
    lines.push('Content verified: ' + content.verifiedOn);
    lines.push('');
    lines.push('Outstanding items:');
    var any = false;
    phases.forEach(function (phase) {
      phaseRequiredItems(phase).forEach(function (item) {
        if (!itemDone(item)) {
          any = true;
          lines.push('- Phase ' + phase.order + ': ' + item.title);
        }
      });
    });
    if (!any) {
      lines.push('- None. Every phase is complete.');
    }
    return lines.join('\n');
  }

  function copyText(text, label, show) {
    function fallback() {
      var dialog = $('ppc-copy-dialog');
      if (!dialog) {
        dialog = document.createElement('dialog');
        dialog.id = 'ppc-copy-dialog';
        dialog.className = 'ppc-dialog';
        dialog.setAttribute('aria-labelledby', 'ppc-copy-title');
        dialog.innerHTML =
          '<h2 id="ppc-copy-title">' +
          esc(label || 'Copy this text') +
          '</h2><p class="ppc-hint">Select the text and copy it, or use the copy button.</p>' +
          '<div class="ppc-field"><label for="ppc-copy-text">Text</label><textarea id="ppc-copy-text" rows="12" readonly></textarea></div>' +
          '<div class="ppc-actions"><button type="button" class="ppc-btn ppc-btn-quiet" data-close-copy>Close</button>' +
          '<button type="button" class="ppc-btn ppc-btn-primary" data-copy-again>Copy</button></div>';
        document.body.appendChild(dialog);
      }
      var area = $('ppc-copy-text');
      if (area) {
        area.value = text;
      }
      if (dialog.showModal) {
        dialog.showModal();
      }
      if (area) {
        area.focus();
        area.select();
      }
    }
    if (show) {
      fallback();
      return;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        live('Copied.');
      }, fallback);
    } else {
      fallback();
    }
  }

  /* ---------- help ---------- */

  function openHelp(phaseId) {
    var dialog = $('ppc-help-dialog');
    if (!dialog) {
      return;
    }
    helpPhaseId = phaseId;
    helpStartedAt = Date.now();
    var label = $('ppc-help-phase');
    if (label) {
      label.textContent = phaseId
        ? 'Phase ' + phaseNumber(phaseId) + ': ' + (findPhase(phaseId) || {}).title
        : '';
    }
    var message = $('ppc-help-message');
    if (message) {
      message.value = '';
    }
    var contact = $('ppc-help-contact');
    if (contact) {
      contact.value = '';
    }
    var trap = $('ppc-help-company');
    if (trap) {
      trap.value = '';
    }
    var error = $('ppc-help-error');
    if (error) {
      error.textContent = '';
    }
    lastFocus = document.activeElement;
    if (dialog.showModal) {
      dialog.showModal();
    }
    if (message) {
      message.focus();
    }
  }

  function findPhase(phaseId) {
    var phases = currentPhases();
    for (var i = 0; i < phases.length; i += 1) {
      if (phases[i].id === phaseId) {
        return phases[i];
      }
    }
    return null;
  }

  function closeHelp() {
    var dialog = $('ppc-help-dialog');
    if (dialog && dialog.open) {
      dialog.close();
    }
    if (lastFocus && lastFocus.focus) {
      lastFocus.focus();
    }
  }

  function helpFallback(message, contact) {
    var text =
      'PPC help request\n' +
      'Name: ' +
      state.displayName +
      '\nShort code: ' +
      (state.shortCode || 'not synced') +
      '\nPhase: ' +
      (helpPhaseId
        ? phaseNumber(helpPhaseId) + ' ' + ((findPhase(helpPhaseId) || {}).title || '')
        : '') +
      '\nStuck on: ' +
      message +
      '\nReply to: ' +
      contact;
    closeHelp();
    copyText(text, 'Send this to Garfield on WhatsApp', true);
    live('Request copied. Send it to Garfield on WhatsApp.');
  }

  function submitHelp(event) {
    event.preventDefault();
    var messageEl = $('ppc-help-message');
    var contactEl = $('ppc-help-contact');
    var errorEl = $('ppc-help-error');
    var message = messageEl ? messageEl.value.trim() : '';
    var contact = contactEl ? contactEl.value.trim() : '';
    if (message.length < 5) {
      if (errorEl) {
        errorEl.textContent = 'Say what you are stuck on in a sentence or two.';
      }
      return;
    }
    if (contact.length < 3) {
      if (errorEl) {
        errorEl.textContent = 'Add a phone number or email so I can reply.';
      }
      return;
    }
    var send = $('ppc-help-send');
    if (send) {
      send.disabled = true;
    }
    var payload = {
      id: state.applicantId || '',
      phaseId: helpPhaseId,
      message: message,
      contact: contact,
      trap: ($('ppc-help-company') || {}).value || '',
      elapsedMs: Date.now() - helpStartedAt
    };
    function fail(reason) {
      if (send) {
        send.disabled = false;
      }
      if (errorEl) {
        errorEl.textContent = reason + ' You can copy the request instead.';
      }
      helpFallback(message, contact);
    }
    var sendRequest = function () {
      return api('/api/ppc/help', {
        method: 'POST',
        headers: { 'X-PPC-Secret': state.secret || '' },
        body: payload
      });
    };
    var prepare = state.applicantId
      ? Promise.resolve()
      : syncNow().then(function () {
          payload.id = state.applicantId || '';
        });
    prepare
      .then(function () {
        if (!state.applicantId) {
          fail('The plan is not synced yet.');
          return null;
        }
        return sendRequest();
      })
      .then(function (result) {
        if (!result) {
          return;
        }
        if (send) {
          send.disabled = false;
        }
        if (!result.ok) {
          fail((result.data && result.data.error) || 'The request was not sent.');
          return;
        }
        closeHelp();
        live('Request sent. Garfield will reply to the contact you gave.');
        setSync('Help request sent. Garfield can see your exact phase.', 'ok');
      })
      .catch(function () {
        fail('No connection.');
      });
  }

  /* ---------- summary page ---------- */

  function renderSummaryPage() {
    var root = $('ppc-summary-root');
    if (!root) {
      return;
    }
    state = loadState();
    if (!state || !state.displayName) {
      root.innerHTML =
        '<section class="ppc-hero"><h1>Plan summary</h1><p class="ppc-lede">There is no plan on this device yet.</p></section>' +
        '<div class="ppc-empty"><p>Build the checklist first, then come back here to print it.</p>' +
        '<p><a class="ppc-btn ppc-btn-primary" href="/tools/ppc">Open the walkthrough</a></p></div>';
      return;
    }
    var t = trackInfo(state.track);
    var phases = currentPhases();
    var progress = progressNow();
    var headHtml =
      '<section class="ppc-summary-head"><h1>' +
      esc(state.displayName) +
      '</h1>' +
      '<p class="ppc-lede">' +
      esc(t ? t.label : state.track) +
      (state.track === 'D' ? ', Grade ' + esc(state.grade) : '') +
      '</p>' +
      '<div class="ppc-summary-meta"><span>Short code: <strong>' +
      esc(state.shortCode || 'not synced') +
      '</strong></span><span>Progress: <strong>' +
      esc(
        progress.phasesDone + ' of ' + progress.phasesTotal + ' phases, ' + progress.percent + '%'
      ) +
      '</strong></span><span>Last updated: <strong>' +
      esc(new Date(state.updatedAt).toLocaleString()) +
      '</strong></span><span>Statutory figures verified: <strong>' +
      esc(content.verifiedOn) +
      '</strong></span></div></section>';
    var phaseHtml = phases
      .map(function (phase) {
        var items = phase.items
          .map(function (item) {
            var done = itemDone(item);
            return (
              '<li class="' +
              (done ? 'is-done' : '') +
              '"><span>' +
              (done ? 'Done' : 'Open') +
              '</span><span>' +
              esc(item.title) +
              '</span></li>'
            );
          })
          .join('');
        return (
          '<section class="ppc-summary-phase"><h2>Phase ' +
          esc(phase.order) +
          ': ' +
          esc(phase.title) +
          '</h2><ul>' +
          items +
          '</ul><p class="ppc-summary-note"><strong>After this phase.</strong> ' +
          esc(phase.afterNote) +
          '</p></section>'
        );
      })
      .join('');
    root.innerHTML = headHtml + phaseHtml;
  }

  /* ---------- events ---------- */

  function bindIntake() {
    var form = $('ppc-intake-form');
    if (!form) {
      return;
    }
    form.addEventListener('click', function (event) {
      var next = event.target.closest('[data-step-next]');
      if (next) {
        var need = needValue();
        var nameEl = $('ppc-name');
        if (nameEl && nameEl.value.trim().length < 2) {
          setIntakeError('Enter your name or business name.');
          nameEl.focus();
          return;
        }
        if (!need) {
          setIntakeError('Choose what you need first.');
          return;
        }
        setIntakeError('');
        var current = document.querySelector('.ppc-step:not([hidden])');
        var step = current ? Number(current.getAttribute('data-step')) : 1;
        if (step === 1) {
          setStep(need === 'A' || need === 'B' ? 3 : 2);
        } else {
          setStep(3);
        }
        return;
      }
      var back = event.target.closest('[data-step-back]');
      if (back) {
        var visible = document.querySelector('.ppc-step:not([hidden])');
        var at = visible ? Number(visible.getAttribute('data-step')) : 1;
        var needNow = needValue();
        if (at === 3) {
          setStep(needNow === 'A' || needNow === 'B' ? 1 : 2);
        } else {
          setStep(1);
        }
      }
    });

    form.addEventListener('change', function (event) {
      if (event.target.name === 'need') {
        refreshStepTwo();
        refreshExpiry();
      }
      if (event.target.name === 'holding' && event.target.value === 'tcc') {
        refreshExpiry();
      }
      if (event.target.id === 'ppc-grade') {
        refreshStepTwo();
      }
      if (event.target.id === 'ppc-largest' || event.target.id === 'ppc-staff') {
        refreshRecommendation();
      }
    });

    var use = $('ppc-use-recommend');
    if (use) {
      use.addEventListener('click', function () {
        var grade = use.getAttribute('data-grade');
        var select = $('ppc-grade');
        if (grade && select) {
          select.value = grade;
          refreshStepTwo();
          live('Grade ' + grade + ' selected.');
        }
      });
    }

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      buildPlan();
    });
  }

  function bindPlan() {
    var host = $('ppc-phases');
    if (!host) {
      return;
    }
    host.addEventListener('click', function (event) {
      var toggle = event.target.closest('[data-toggle]');
      if (toggle) {
        var id = toggle.getAttribute('data-toggle');
        state.openPhase = state.openPhase === id ? null : id;
        state.hintDismissed = true;
        persist();
        renderPhases();
        // The list is rebuilt, so put focus back on the bar that was used.
        // Without this it drops to the document body and keyboard users lose
        // their place.
        var again = host.querySelector('[data-toggle="' + id + '"]');
        if (again) {
          again.focus();
        }
        return;
      }
      var next = event.target.closest('[data-next]');
      if (next) {
        state.openPhase = next.getAttribute('data-next');
        state.hintDismissed = true;
        persist();
        renderPhases();
        var head = host.querySelector(
          '.ppc-phase[data-phase="' + state.openPhase + '"] .ppc-phase-head'
        );
        if (head) {
          head.focus();
          head.scrollIntoView({ block: 'start' });
        }
        return;
      }
      var help = event.target.closest('[data-help]');
      if (help) {
        openHelp(help.getAttribute('data-help'));
      }
    });
    host.addEventListener('change', function (event) {
      var input = event.target;
      if (!input.getAttribute || !input.getAttribute('data-item')) {
        return;
      }
      var id = input.getAttribute('data-item');
      if (input.checked) {
        state.checked[id] = true;
        delete state.overrides[id];
      } else {
        delete state.checked[id];
        state.overrides[id] = true;
      }
      persist();
      renderPlan();
      var again = $('ppc-item-' + id);
      if (again) {
        again.focus();
      }
      syncSoon();
    });

    document.addEventListener('click', function (event) {
      var copy = event.target.closest('[data-copy-code]');
      if (copy) {
        copyText(copy.getAttribute('data-copy-code'), 'Short code');
        return;
      }
      if (event.target.closest('[data-close-copy]')) {
        var dialog = $('ppc-copy-dialog');
        if (dialog && dialog.close) {
          dialog.close();
        }
        return;
      }
      if (event.target.closest('[data-copy-again]')) {
        var area = $('ppc-copy-text');
        if (area) {
          area.select();
          copyText(area.value, 'Copy this text');
        }
      }
    });

    var print = $('ppc-print');
    if (print) {
      print.addEventListener('click', function () {
        window.print();
      });
    }
    var save = $('ppc-summary');
    if (save) {
      save.addEventListener('click', function () {
        copyText(summaryText(), 'Save my progress', true);
      });
    }
    var edit = $('ppc-edit');
    if (edit) {
      edit.addEventListener('click', showIntake);
    }
    var reset = $('ppc-reset');
    if (reset) {
      reset.addEventListener('click', function () {
        if (!window.confirm('Reset the plan and clear the saved checklist on this device?')) {
          return;
        }
        var id = state.applicantId;
        var secret = state.secret;
        clearStored();
        state = null;
        if (id && secret) {
          api('/api/ppc/self/' + encodeURIComponent(id) + '/archive', {
            method: 'POST',
            headers: { 'X-PPC-Secret': secret },
            body: {}
          }).catch(function () {
            /* The local reset already happened; the operator copy is archived next sync. */
          });
        }
        var intake = $('ppc-intake');
        var plan = $('ppc-plan');
        if (intake) {
          intake.hidden = false;
        }
        if (plan) {
          plan.hidden = true;
        }
        var form = $('ppc-intake-form');
        if (form) {
          form.reset();
        }
        setIntakeError('');
        setStep(1);
        refreshStepTwo();
        refreshExpiry();
        live('Plan reset.');
      });
    }
  }

  function bindHelp() {
    var dialog = $('ppc-help-dialog');
    if (!dialog) {
      return;
    }
    var cancel = $('ppc-help-cancel');
    if (cancel) {
      cancel.addEventListener('click', closeHelp);
    }
    var form = $('ppc-help-form');
    if (form) {
      form.addEventListener('submit', submitHelp);
    }
    dialog.addEventListener('cancel', function (event) {
      event.preventDefault();
      closeHelp();
    });
  }

  /* ---------- boot ---------- */

  if (view === 'summary') {
    renderSummaryPage();
    var printButton = $('ppc-print');
    if (printButton) {
      printButton.addEventListener('click', function () {
        window.print();
      });
    }
    return;
  }

  // Printing must show every phase, open or closed. The print sheet used to
  // force display:block on a [hidden] body, which also paints collapsed
  // phases on screen; unhiding for the print job keeps one source of truth.
  var printOpened = [];
  window.addEventListener('beforeprint', function () {
    printOpened = [];
    document.querySelectorAll('.ppc-phase-body[hidden]').forEach(function (el) {
      printOpened.push(el);
      el.hidden = false;
    });
  });
  window.addEventListener('afterprint', function () {
    printOpened.forEach(function (el) {
      el.hidden = true;
    });
    printOpened = [];
  });

  if (view !== 'tool') {
    return;
  }

  state = loadState();
  bindIntake();
  bindPlan();
  bindHelp();
  refreshExpiry();
  if (state && state.displayName) {
    showPlan();
  } else {
    showIntake();
  }
  window.addEventListener('online', function () {
    if (state && state.displayName) {
      syncNow();
    }
  });
})();
