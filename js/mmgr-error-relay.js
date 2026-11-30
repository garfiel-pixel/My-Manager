/* ============================================================
   My MaNaGeR - central error relay (owner 2026-11-30)
   ------------------------------------------------------------
   Deliberately standalone: no MMGR module, no bundle, no webhook
   configuration. Every served page loads this one external script, so a
   fault in the app's own JS still reaches the logbook. It records:

     - window error / unhandled promise rejection;
     - a same-origin /api call that returns 5xx or cannot reach the server;
     - deliberate MMGR.reportError(message, action) calls.

   When the SAME action later succeeds, MMGR.reportSuccess(action) (or the
   built-in fetch observer) tells the server to auto-close the open row for
   this device. Nothing else is sent: no project data, no form values, no
   headers. The server redacts the message again before storing it.

   All failures are silent to the visitor. Nothing here may throw into the
   page it is watching.
   ============================================================ */
(function () {
  'use strict';
  if (window.__mmgrErrorRelay) {
    return;
  }
  window.__mmgrErrorRelay = true;

  var DEV_KEY = 'mmgr_err_device';
  var QUEUE_KEY = 'mmgr_err_queue';
  var PENDING_KEY = 'mmgr_err_pending';
  var MAX_QUEUE = 40;
  var VERSION = 'web-2026-11-30';

  function lsGet(key) {
    try {
      return localStorage.getItem(key) || '';
    } catch (e) {
      return '';
    }
  }
  function lsSet(key, value) {
    try {
      if (value) {
        localStorage.setItem(key, value);
      } else {
        localStorage.removeItem(key);
      }
    } catch (e) {
      /* a private tab may refuse storage; the page still works */
    }
  }
  function jsonGet(key) {
    try {
      var v = JSON.parse(lsGet(key) || '[]');
      return Array.isArray(v) ? v : [];
    } catch (e) {
      return [];
    }
  }
  function jsonSet(key, arr) {
    try {
      lsSet(key, JSON.stringify(arr.slice(-MAX_QUEUE)));
    } catch (e) {
      /* ignored */
    }
  }

  var counter = 0;
  function deviceId() {
    var id = lsGet(DEV_KEY);
    if (id) {
      return id;
    }
    try {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') {
        id = window.crypto.randomUUID();
      } else if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
        var bytes = new Uint8Array(16);
        window.crypto.getRandomValues(bytes);
        id = Array.prototype.map
          .call(bytes, function (b) {
            return ('0' + b.toString(16)).slice(-2);
          })
          .join('');
      }
    } catch (e) {
      id = '';
    }
    if (!id) {
      counter += 1;
      id = 'd' + Date.now().toString(36) + counter.toString(36);
    }
    lsSet(DEV_KEY, id);
    return id;
  }

  function pageName() {
    var p = '/';
    try {
      p = String(location.pathname || '/').split(/[?#]/)[0] || '/';
    } catch (e) {
      /* ignored */
    }
    // An invitation token lives in the path; it is never an error location.
    return p.replace(/^\/team\/accept\/[A-Za-z0-9_-]+/, '/team/accept').slice(0, 200);
  }

  function deliver(url, payload, onFail) {
    try {
      var res = fetch(url, {
        method: 'POST',
        credentials: 'same-origin',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res && typeof res.then === 'function') {
        res.then(
          function (r) {
            if (!r || !r.ok) {
              if (onFail) {
                onFail();
              }
            } else {
              flush();
            }
          },
          function () {
            if (onFail) {
              onFail();
            }
          }
        );
      }
    } catch (e) {
      if (onFail) {
        onFail();
      }
    }
  }

  function flush() {
    var queued = jsonGet(QUEUE_KEY);
    if (!queued.length) {
      return;
    }
    lsSet(QUEUE_KEY, '');
    queued.forEach(function (item) {
      deliver('/api/errors/report', item, function () {
        var current = jsonGet(QUEUE_KEY);
        current.push(item);
        jsonSet(QUEUE_KEY, current);
      });
    });
  }

  // Defence in depth: the server redacts again before storage, but a secret
  // should not even leave the browser in the first place. Mirrors the server's
  // redactString shapes (bearer/basic, JWT, provider keys, cookie pairs).
  function scrub(value) {
    var s = String(value === undefined || value === null ? '' : value);
    s = s.replace(/\b(bearer|basic)(\s+)[A-Za-z0-9._~+/-]{8,}=*/gi, function (m, scheme) {
      return scheme + ' [redacted]';
    });
    s = s.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[redacted]');
    s = s.replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, '[redacted]');
    s = s.replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[redacted]');
    s = s.replace(/\bgh[pousr]_[A-Za-z0-9]{16,}\b/g, '[redacted]');
    s = s.replace(
      /([A-Za-z0-9_-]*(?:session|token|key|secret)[A-Za-z0-9_-]*)=([^;\s"']+)/gi,
      function (m, name) {
        return name + '=[redacted]';
      }
    );
    return s;
  }

  function capture(msg, action) {
    try {
      var text = scrub(msg).slice(0, 500);
      if (!text) {
        text = 'unknown error';
      }
      var label = String(action || 'app').slice(0, 80) || 'app';
      // Register the action so a later success on this device can auto-close
      // it. Deliberate reportError() calls get the same treatment as a caught
      // fetch failure, which is what makes the round-trip work.
      markPending(label);
      var item = {
        kind: 'error',
        page: pageName(),
        action: label,
        msg: text,
        device: deviceId(),
        version: VERSION
      };
      deliver('/api/errors/report', item, function () {
        var current = jsonGet(QUEUE_KEY);
        current.push(item);
        jsonSet(QUEUE_KEY, current);
      });
    } catch (e) {
      /* the reporter never throws */
    }
  }

  function resolve(action) {
    try {
      var label = String(action || 'app').slice(0, 80) || 'app';
      var pending = jsonGet(PENDING_KEY);
      var idx = pending.indexOf(label);
      if (idx === -1) {
        return;
      }
      pending.splice(idx, 1);
      jsonSet(PENDING_KEY, pending);
      deliver('/api/errors/resolve', {
        kind: 'ok',
        action: label,
        device: deviceId(),
        page: pageName(),
        version: VERSION
      });
    } catch (e) {
      /* ignored */
    }
  }

  function markPending(action) {
    try {
      var pending = jsonGet(PENDING_KEY);
      if (pending.indexOf(action) === -1) {
        pending.push(action);
        jsonSet(PENDING_KEY, pending.slice(-MAX_QUEUE));
      }
    } catch (e) {
      /* ignored */
    }
  }

  // ---- Global faults -------------------------------------------------------
  if (window.addEventListener) {
    window.addEventListener(
      'error',
      function (e) {
        capture((e && e.message) || 'window error', 'global');
      },
      true
    );
    window.addEventListener('unhandledrejection', function (e) {
      var r = e && e.reason;
      capture(r && r.message ? r.message : String(r || 'unhandled rejection'), 'promise');
    });
    window.addEventListener('online', flush);
  }

  // ---- Same-origin API observation ----------------------------------------
  // Wraps fetch only to OBSERVE. The original promise, arguments and `this`
  // are passed through untouched, so no caller can tell the wrapper is there.
  var originalFetch = window.fetch;
  if (typeof originalFetch === 'function') {
    window.fetch = function () {
      var args = arguments;
      var info = requestInfo(args[0], args[1]);
      var out;
      try {
        out = originalFetch.apply(this, args);
      } catch (e) {
        if (info) {
          capture('network request failed', info.action);
        }
        throw e;
      }
      if (!out || typeof out.then !== 'function') {
        return out;
      }
      return out.then(
        function (res) {
          if (info && res && res.status >= 500) {
            capture('request failed with HTTP ' + res.status, info.action);
          } else if (info && res && res.status < 400) {
            resolve(info.action);
          }
          return res;
        },
        function (err) {
          if (info) {
            capture('network request failed', info.action);
          }
          throw err;
        }
      );
    };
  }

  function requestInfo(input, init) {
    try {
      var raw = typeof input === 'string' ? input : input && input.url;
      if (!raw) {
        return null;
      }
      var u = new URL(raw, location.href);
      if (u.origin !== location.origin || u.pathname.indexOf('/api/') !== 0) {
        return null;
      }
      // The relay's own traffic must never observe itself.
      if (u.pathname.indexOf('/api/errors/') === 0) {
        return null;
      }
      var method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      return { action: method + ' ' + u.pathname.slice(0, 80) };
    } catch (e) {
      return null;
    }
  }

  // ---- Public API ----------------------------------------------------------
  window.MMGR = window.MMGR || {};
  window.MMGR.reportError = function (msg, action) {
    capture(msg, action);
  };
  window.MMGR.reportSuccess = function (action) {
    resolve(action);
  };

  flush();
})();
