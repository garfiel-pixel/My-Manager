/* ============================================================
   My MaNaGeR - central error relay (owner 2026-11-30)
   ------------------------------------------------------------
   Deliberately standalone: no MMGR module, no bundle, no webhook
   configuration. Every served page loads this one external script, so a
   fault in the app's own JS still reaches the logbook. It records:

     exception  an uncaught script error (window 'error');
     rejection  an unhandled promise rejection;
     resource   a script/style/image/font/media that failed to load;
     csp        a Content-Security-Policy violation;
     api        a same-origin /api call that answered 5xx;
     network    a same-origin /api call that never reached the server;
     console    a console.error() from the app or a library;
     handled    a deliberate MMGR.reportHandled() refusal (a blocked task,
                not a crash - e.g. the calculator refusing a line).

   The kind is what lets the owner triage: a 'resource' fault is a deploy
   problem, a 'handled' row is a product problem, a 'console' row is usually
   a library complaining.

   When the SAME action later succeeds, MMGR.reportSuccess(action) (or the
   built-in fetch/XHR observer) tells the server to auto-close the open row
   for this device. Nothing else is sent: no project data, no form values, no
   headers. The server redacts the message again before storing it.

   Noise is filtered on purpose. A reporter that cries wolf gets ignored:
   Chrome's "ResizeObserver loop" warning, the opaque "Script error." from a
   cross-origin script, errors raised inside a browser extension, and a user
   aborting a request are all NOT faults and are never sent.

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
  // A page that loops a fault can fire thousands of events a second. The
  // server dedupes by fingerprint, so a cap costs no diagnostic detail; it
  // only stops the browser posting in a storm.
  var MAX_CAPTURES = 25;
  var VERSION = 'web-2026-11-30';

  var KIND_EXCEPTION = 'exception';
  var KIND_REJECTION = 'rejection';
  var KIND_RESOURCE = 'resource';
  var KIND_CSP = 'csp';
  var KIND_API = 'api';
  var KIND_NETWORK = 'network';
  var KIND_CONSOLE = 'console';
  var KIND_HANDLED = 'handled';

  // Benign by construction - reporting these would bury the real faults.
  var NOISE = [
    /^Script error\.?$/i,
    /ResizeObserver loop/i,
    /^AbortError\b/i,
    /The user aborted a request/i,
    /^Non-Error (promise )?rejection/i,
    /^Load failed$/i
  ];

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

  // A URL is never stored whole: the file name is what identifies a broken
  // asset, and the query string is where a token would hide.
  function basename(url) {
    try {
      var s = String(url || '');
      if (!s) {
        return '';
      }
      s = s.split(/[?#]/)[0];
      var parts = s.split('/');
      var last = parts[parts.length - 1] || parts[parts.length - 2] || '';
      return last.slice(0, 60);
    } catch (e) {
      return '';
    }
  }

  function isNoise(text) {
    for (var i = 0; i < NOISE.length; i++) {
      if (NOISE[i].test(text)) {
        return true;
      }
    }
    return false;
  }

  // An error thrown inside an extension is not our bug, and its URL is not
  // something we can act on.
  function fromExtension(file) {
    var f = String(file || '');
    return (
      f.indexOf('chrome-extension://') === 0 ||
      f.indexOf('moz-extension://') === 0 ||
      f.indexOf('safari-extension://') === 0 ||
      f.indexOf('safari-web-extension://') === 0
    );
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

  var autoCaptures = 0;
  var onceCaptures = 0;
  var seenOnce = {};

  /* capture(message, action, kind, mode)
       mode 'auto'  - every occurrence is sent (the server counts them);
       mode 'once'  - the first occurrence per page load is sent (loops);
       mode 'force' - a deliberate API call: no noise filter, no cap.

     The two automatic modes have SEPARATE budgets, so a page that sprays
     console warnings can never crowd out the exception that explains them. */
  function capture(msg, action, kind, mode) {
    try {
      var text = scrub(msg).slice(0, 500);
      if (!text) {
        text = 'unknown error';
      }
      if (mode !== 'force') {
        if (isNoise(text)) {
          return;
        }
        if (mode === 'once') {
          if (onceCaptures >= MAX_CAPTURES) {
            return;
          }
        } else if (autoCaptures >= MAX_CAPTURES) {
          return;
        }
      }
      var label = String(action || 'app').slice(0, 80) || 'app';
      if (mode === 'once') {
        var fp = label + '|' + text;
        if (seenOnce[fp]) {
          return;
        }
        seenOnce[fp] = 1;
        onceCaptures += 1;
      } else if (mode !== 'force') {
        autoCaptures += 1;
      }
      // Register the action so a later success on this device can auto-close
      // it. Deliberate reportError() calls get the same treatment as a caught
      // fetch failure, which is what makes the round-trip work.
      markPending(label);
      var item = {
        kind: kind || KIND_EXCEPTION,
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
        var t = e && e.target;
        // A resource failure arrives as a plain Event whose target is the
        // element that failed; a script error arrives as an ErrorEvent.
        if (t && t !== window && t !== document && t.tagName) {
          var tag = String(t.tagName).toLowerCase();
          var url = t.src || t.href || t.currentSrc || '';
          capture(
            tag + ' failed to load' + (basename(url) ? ': ' + basename(url) : ''),
            'resource:' + tag,
            KIND_RESOURCE,
            'once'
          );
          return;
        }
        if (fromExtension(e && e.filename)) {
          return;
        }
        var where = basename(e && e.filename);
        capture(
          ((e && e.message) || 'window error') + (where ? ' (' + where + ')' : ''),
          'global',
          KIND_EXCEPTION,
          'auto'
        );
      },
      true
    );
    window.addEventListener('unhandledrejection', function (e) {
      var r = e && e.reason;
      var text;
      if (r && typeof r.message === 'string' && r.message) {
        text = r.message;
      } else if (r === undefined || r === null) {
        text = 'unhandled rejection with no reason';
      } else {
        try {
          text = typeof r === 'string' ? r : JSON.stringify(r).slice(0, 300);
        } catch (err) {
          text = String(r);
        }
      }
      capture(text, 'promise', KIND_REJECTION, 'auto');
    });
    window.addEventListener('online', flush);
  }

  // ---- Content-Security-Policy --------------------------------------------
  // A blocked resource means the page is missing code the deploy expected to
  // be there - a class of fault that otherwise only appears in DevTools.
  //
  // Two filters keep this honest (measured live 2026-11-30): a REPORT-ONLY
  // policy changed nothing, so the resource ran and the page is fine; and a
  // blocked THIRD PARTY is not ours to fix - Cloudflare's injected analytics
  // beacon is refused on purpose until the visitor accepts analytics, and
  // reporting that would log the privacy gate as an error on every visit.
  // Only our own code being blocked is a fault.
  if (document.addEventListener) {
    document.addEventListener('securitypolicyviolation', function (e) {
      try {
        if (e && e.disposition === 'report') {
          return;
        }
        var uri = String((e && e.blockedURI) || '');
        var ours =
          uri === 'inline' ||
          uri === 'eval' ||
          uri === 'wasm-eval' ||
          uri === location.origin ||
          uri.indexOf(location.origin + '/') === 0;
        if (!ours) {
          return;
        }
        var directive = (e && e.violatedDirective) || 'a policy';
        capture(
          'CSP blocked ' + directive + (uri ? ': ' + basename(uri) : ''),
          'csp',
          KIND_CSP,
          'once'
        );
      } catch (err) {
        /* ignored */
      }
    });
  }

  // ---- console.error ------------------------------------------------------
  // Libraries swallow exceptions and log them here; without this hook those
  // faults never reach the logbook.
  function argText(v) {
    try {
      if (v === undefined) {
        return 'undefined';
      }
      if (v === null) {
        return 'null';
      }
      if (typeof v === 'string') {
        return v;
      }
      if (v instanceof Error) {
        return v.message || String(v);
      }
      if (typeof v === 'object') {
        return JSON.stringify(v).slice(0, 300);
      }
      return String(v);
    } catch (e) {
      return '[unserialisable]';
    }
  }
  if (window.console && typeof window.console.error === 'function') {
    var consoleError = window.console.error;
    window.console.error = function () {
      try {
        var parts = [];
        for (var i = 0; i < arguments.length; i++) {
          parts.push(argText(arguments[i]));
        }
        var text = parts.join(' ').slice(0, 400);
        if (text) {
          capture(text, 'console', KIND_CONSOLE, 'once');
        }
      } catch (e) {
        /* ignored */
      }
      return consoleError.apply(window.console, arguments);
    };
  }

  // ---- Same-origin API observation ----------------------------------------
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

  function isAbort(err) {
    try {
      return !!err && (err.name === 'AbortError' || /abort/i.test(String(err.message || '')));
    } catch (e) {
      return false;
    }
  }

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
          capture('network request failed', info.action, KIND_NETWORK, 'once');
        }
        throw e;
      }
      if (!out || typeof out.then !== 'function') {
        return out;
      }
      return out.then(
        function (res) {
          if (info && res && res.status >= 500) {
            capture('request failed with HTTP ' + res.status, info.action, KIND_API, 'once');
          } else if (info && res && res.status < 400) {
            resolve(info.action);
          }
          return res;
        },
        function (err) {
          // A user who cancels is not a fault, and neither is a request the
          // page itself aborted on navigation.
          if (info && !isAbort(err)) {
            capture('network request failed', info.action, KIND_NETWORK, 'once');
          }
          throw err;
        }
      );
    };
  }

  // XHR is rarer here, but a library that still uses it would otherwise be
  // invisible to the relay.
  if (window.XMLHttpRequest && window.XMLHttpRequest.prototype) {
    var xhrOpen = window.XMLHttpRequest.prototype.open;
    var xhrSend = window.XMLHttpRequest.prototype.send;
    window.XMLHttpRequest.prototype.open = function (method, url) {
      try {
        var info = requestInfo(url, { method: method });
        this.__mmgrAction = info ? info.action : '';
      } catch (e) {
        /* ignored */
      }
      return xhrOpen.apply(this, arguments);
    };
    window.XMLHttpRequest.prototype.send = function () {
      var xhr = this;
      try {
        if (xhr.__mmgrAction) {
          xhr.addEventListener('load', function () {
            if (xhr.status >= 500) {
              capture('request failed with HTTP ' + xhr.status, xhr.__mmgrAction, KIND_API, 'once');
            } else if (xhr.status > 0 && xhr.status < 400) {
              resolve(xhr.__mmgrAction);
            }
          });
          xhr.addEventListener('error', function () {
            capture('network request failed', xhr.__mmgrAction, KIND_NETWORK, 'once');
          });
          xhr.addEventListener('timeout', function () {
            capture('request timed out', xhr.__mmgrAction, KIND_NETWORK, 'once');
          });
        }
      } catch (e) {
        /* ignored */
      }
      return xhrSend.apply(this, arguments);
    };
  }

  // ---- Public API ----------------------------------------------------------
  window.MMGR = window.MMGR || {};
  // A fault: an exception, or anything the app decided is a real failure.
  window.MMGR.reportError = function (msg, action, kind) {
    capture(msg, action, kind || KIND_EXCEPTION, 'force');
  };
  // A blocked task the app handled in words (a refusal, not a crash). It is
  // logged so the owner can see the product problem, and it still auto-closes
  // when the same action later succeeds.
  window.MMGR.reportHandled = function (msg, action) {
    capture(msg, action, KIND_HANDLED, 'force');
  };
  window.MMGR.reportSuccess = function (action) {
    resolve(action);
  };

  flush();
})();
