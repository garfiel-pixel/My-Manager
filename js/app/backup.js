/* ============================================================
   My MaNaGeR , Backup & Cloud-Sync UI
   Header backup indicator, auto-save debounce, backup popover.
   Extracted from mmgr-app.js.
   ============================================================ */
var MMGR = window.MMGR || {};

(function (ns) {
  'use strict';

  const U = ns.Utils;
  const $ = U.$;

  function _toast(msg, type) {
    if (ns.App && ns.App.showToast) {
      ns.App.showToast(msg, type);
    }
  }

  // Background cloud auto-sync debounce
  let _cloudAutoTimer = null;
  const CLOUD_AUTO_IDLE_MS = 10000;

  // Wave 2 (owner 2026-11-10): a session-owner project holds NO local code -
  // the Google session is the credential. The old check looked only at codes,
  // so a cloud project opened from the launcher (signed in, no code) never
  // scheduled a background push and "should naturally update" was false.
  // activeCredential() answers for every credential shape the save path uses.
  function cloudLinked() {
    const C = window.MMGR.Cloud;
    if (!C) {
      return false;
    }
    if (C._activeCredential) {
      try {
        if (C._activeCredential()) {
          return true;
        }
      } catch (e) {
        /* fall through to the code checks */
      }
    }
    if (C.getCode && C.getCode()) {
      return true;
    }
    if (C.getECode && C.getECode()) {
      return true;
    }
    return false;
  }

  function scheduleCloudAutoSave() {
    if (cloudLinked()) {
      armCloudAutoSave();
      return;
    }
    // A phone may reopen a linked project before its session can be
    // checked. Retain the retry marker without treating it as authority.
    if (Number.isSafeInteger(ns.State?.getLiveState?.()?.revision)) {
      ns.Cloud?._markPendingSync?.();
    }
    // The session probe has not settled yet (first seconds of a boot). Ask
    // the module to settle it once, then arm only if the project really is
    // linked - an unlinked project must not start a probe on every edit.
    const C = window.MMGR.Cloud;
    if (!C || !C.ensureLinked) {
      return;
    }
    Promise.resolve(C.ensureLinked()).then(
      function (ok) {
        if (ok) {
          armCloudAutoSave();
        }
      },
      function () {
        /* offline - nothing to schedule */
      }
    );
  }

  function armCloudAutoSave() {
    // Post-release backup audit: the header chip reports "Syncing" from the
    // moment an edit schedules a push until the server confirms it, instead
    // of keeping "Synced to cloud" during the debounce window.
    const C = window.MMGR.Cloud;
    if (C && C._markPendingSync) {
      try {
        C._markPendingSync();
      } catch (e) {
        /* indicator is best-effort */
      }
    }
    // A continuous edit session still publishes every ten seconds.
    if (_cloudAutoTimer) {
      return;
    }
    _cloudAutoTimer = setTimeout(function () {
      _cloudAutoTimer = null;
      if (C && C.autoSaveToCloud && !cloudReadOnly()) {
        try {
          C.autoSaveToCloud();
        } catch (e) {
          /* never throws */
        }
      }
    }, CLOUD_AUTO_IDLE_MS);
  }

  function flushCloudAutoSave() {
    if (!_cloudAutoTimer && !ns.Cloud?._pushState?.().pending) {
      return;
    }
    ns.State?.flushSave?.();
    clearTimeout(_cloudAutoTimer);
    _cloudAutoTimer = null;
    if (!cloudLinked()) {
      return;
    }
    const C = window.MMGR.Cloud;
    if (C && C.autoSaveToCloud && !cloudReadOnly()) {
      try {
        C.autoSaveToCloud({ keepalive: true });
      } catch (e) {
        /* never throws */
      }
    }
  }
  window.addEventListener('pagehide', flushCloudAutoSave);

  // Post-release backup audit: connection changes re-render the header chip
  // (offline never claims "Synced to cloud") and a pending or failed cloud
  // push retries as soon as the browser is back online, without waiting for
  // another edit.
  function renderChip() {
    if (!ns.Render || !ns.Render.renderDirtyIndicator) {
      return;
    }
    try {
      ns.Render.renderDirtyIndicator();
    } catch (e) {
      /* indicator is best-effort */
    }
  }

  function retryPendingPush() {
    const C = window.MMGR.Cloud;
    if (!C || !C.autoSaveToCloud || !cloudLinked() || cloudReadOnly()) {
      return;
    }
    const st = C._pushState ? C._pushState() : { pending: false, failed: false };
    if (!st.pending && !st.failed) {
      return;
    }
    try {
      Promise.resolve(C.autoSaveToCloud()).catch(function () {});
    } catch (e) {
      /* never throws */
    }
  }

  function onConnectionChange() {
    if ($('bk-pop')?.hidden === false) {
      refreshBackupSession();
      bkSyncHint();
    }
    renderChip();
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return;
    }
    retryPendingPush();
  }
  window.addEventListener('online', onConnectionChange);
  window.addEventListener('offline', onConnectionChange);
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      flushCloudAutoSave();
    } else {
      onConnectionChange();
    }
  });

  let sessionProbe = 0;
  async function refreshBackupSession() {
    const row = $('bk-signin');
    const request = ++sessionProbe;
    if (!row) {
      return;
    }
    row.hidden = true;
    delete row.dataset.session;
    if (!navigator.onLine || cloudLinked() || cloudReadOnly() || !ns.Cloud?.checkMe) {
      return;
    }
    const signedIn = await ns.Cloud.checkMe(true, true);
    if (request === sessionProbe && signedIn === false && navigator.onLine) {
      row.dataset.session = 'guest';
      renderChip();
    }
  }

  function bkToggle() {
    const pop = $('bk-pop');
    const ind = $('dirty-ind');
    if (!pop) {
      return;
    }
    if (pop.hidden) {
      refreshBackupSession();
      bkSyncHint();
      pop.hidden = false;
      if (ind) {
        ind.setAttribute('aria-expanded', 'true');
      }
    } else {
      pop.hidden = true;
      if (ind) {
        ind.setAttribute('aria-expanded', 'false');
      }
    }
  }

  function bkClose() {
    const pop = $('bk-pop');
    const ind = $('dirty-ind');
    if (pop && !pop.hidden) {
      pop.hidden = true;
    }
    if (ind) {
      ind.setAttribute('aria-expanded', 'false');
    }
  }

  function cloudReadOnly() {
    const grant = ns.Cloud?.getEScope?.();
    return ns.scope === 'readonly' || grant?.role === 'view' || grant?.role === 'client';
  }

  function cloudHintText(C, linked) {
    if (!linked) {
      return 'Link this project to your account to sync edits across devices.';
    }
    if (C.getECode()) {
      return 'Your permitted edits sync automatically for owner review.';
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return 'You are offline. Edits are saved on this device and sync when you reconnect.';
    }
    const st = C._pushState ? C._pushState() : { pending: false, failed: false };
    if (st.failed) {
      return 'The last cloud sync did not complete. Edits stay safe on this device and retry when connected.';
    }
    if (st.pending) {
      return 'Saving changes to the cloud copy. You can also save now.';
    }
    return 'Edits sync automatically. You can also save now.';
  }

  function bkSyncHint() {
    const el = $('bk-cloud-hint');
    if (!el) {
      return;
    }
    const C = ns.Cloud;
    const button = el.closest('button');
    const linked = cloudLinked();
    const readOnly = cloudReadOnly();
    button.disabled = readOnly || !navigator.onLine;
    button.querySelector('b').textContent = linked ? 'Cloud backup' : 'Backup to cloud';
    if (!navigator.onLine) {
      el.textContent = 'Offline. Your changes stay on this device.';
    } else if (readOnly) {
      el.textContent = 'View only. You cannot publish changes to this project.';
    } else if (linked && C.getSyncMode() === 'manual') {
      el.textContent = 'Manual sync. Changes stay on this device until you publish a snapshot.';
    } else {
      el.textContent = cloudHintText(C, linked);
    }
  }

  function bkCloud() {
    const C = window.MMGR.Cloud;
    bkClose();
    if (cloudReadOnly()) {
      return;
    }
    if (cloudLinked()) {
      clearTimeout(_cloudAutoTimer);
      _cloudAutoTimer = null;
      C.saveToCloud({ interactive: true });
    } else {
      // OWNER 2026-09-20 (no-op fix + CI phase1 C4c contract): "Backup to
      // cloud" on a device with no credential must DO something. Create
      // itself works anonymously (the owner code it hands back IS the
      // credential - phase1 encodes that), so the pill routes a signed-out
      // visitor to sign-in at this exact moment; a signed-in device calls
      // Create directly. Either way the drawer opens so the "what next"
      // surface is visible. checkMe is chained AFTER the drawer render:
      // signIn() needs #cloud-gis-host, which only exists once the cloud
      // section has rendered.
      openDrwToSave(function () {
        if (C && C.checkMe) {
          Promise.resolve(C.checkMe(true, true)).then(
            function (signedIn) {
              if (signedIn) {
                if (C.createProject) {
                  C.createProject();
                }
              } else if (signedIn === null) {
                _toast('Could not check your account. Try again when connected.', 'err');
              } else if (C.signIn) {
                Promise.resolve(C.signIn()).catch(function () {});
              }
            },
            function () {}
          );
        } else if (C && C.createProject) {
          C.createProject(); // no checkMe on this host - behave as before
        }
      });
    }
  }

  // Unlinked drawer open: land on the Controls tab (monolith mechanics),
  // render the cloud section so its sign-in surface exists, then bring the
  // sign-in button into view - the "what do I do next" is visible
  // immediately instead of a bare drawer. `done` (optional) runs after the
  // render settles so callers can chain sign-in prompts on the rendered host.
  function openDrwToSave(done) {
    if (ns.App && ns.App.openDrwToSaveMechanics) {
      ns.App.openDrwToSaveMechanics();
    }
    const C = window.MMGR.Cloud;
    if (!C) {
      if (done) {
        done();
      }
      return;
    }
    const focusSignin = function () {
      const btn =
        document.querySelector('#ctrl-share [data-action="cloudSignIn"]') ||
        document.querySelector('#cloud-section [data-action="cloudSignIn"]');
      if (btn) {
        try {
          btn.scrollIntoView({ block: 'center', behavior: 'auto' });
        } catch (e) {
          try {
            btn.scrollIntoView();
          } catch (e2) {}
        }
        try {
          btn.focus();
        } catch (e) {}
      }
    };
    const settle = function () {
      requestAnimationFrame(function () {
        focusSignin();
        if (done) {
          done(focusSignin);
        }
      });
    };
    if (C.render) {
      Promise.resolve(C.render()).then(settle, settle);
    } else {
      settle();
    }
  }

  // Wave 2 (owner 2026-11-10): a MANUAL project publishes only on demand.
  // The popover row is hidden unless this project's sync mode is manual (see
  // Render.renderDirtyIndicator); this is the click that pushes the waiting
  // snapshot. `force` bypasses autoSaveToCloud's own manual guard.
  function bkCloseSnapshot() {
    const C = window.MMGR.Cloud;
    bkClose();
    if (!C || !C.autoSaveToCloud) {
      return;
    }
    Promise.resolve(C.autoSaveToCloud({ force: true })).then(
      function (ok) {
        _toast(
          ok ? 'Snapshot closed. The cloud copy is up to date.' : 'Could not publish the snapshot.',
          ok ? 'ok' : 'error'
        );
      },
      function () {
        _toast('Could not publish the snapshot.', 'error');
      }
    );
  }

  ns.AppBackup = {
    cloudLinked: cloudLinked,
    cloudReadOnly: cloudReadOnly,
    scheduleCloudAutoSave: scheduleCloudAutoSave,
    flushCloudAutoSave: flushCloudAutoSave,
    cancelQueuedSave: function () {
      clearTimeout(_cloudAutoTimer);
      _cloudAutoTimer = null;
    },
    bkToggle: bkToggle,
    bkClose: bkClose,
    bkSyncHint: bkSyncHint,
    bkCloud: bkCloud,
    bkCloseSnapshot: bkCloseSnapshot,
    // The monolith's MMGR.App.openDrwToSave() is a one-line delegate to this
    // export; it was missing, so any caller of the App export threw.
    openDrwToSave: openDrwToSave
  };
})(MMGR);
window.MMGR = MMGR;
