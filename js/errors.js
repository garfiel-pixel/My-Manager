/* ============================================================
   My MaNaGeR - error logbook page (owner 2026-11-30)
   ------------------------------------------------------------
   Drives /errors. The Worker already returns a real 404 to anyone who is
   not signed in as the owner, so this module never handles auth: it just
   reads the owner-only list API and closes/reopens rows. The session
   cookie travels with `credentials: 'same-origin'`; there is no code to
   type and no token to store.
   ============================================================ */
(function () {
  'use strict';

  var state = { status: 'open', q: '' };
  var searchTimer = 0;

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

  function fmt(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) {
      return String(iso || '');
    }
    var p = function (n) {
      return String(n).padStart(2, '0');
    };
    return (
      d.getFullYear() +
      '-' +
      p(d.getMonth() + 1) +
      '-' +
      p(d.getDate()) +
      ' ' +
      p(d.getHours()) +
      ':' +
      p(d.getMinutes())
    );
  }

  function status(message, kind) {
    var el = $('el-status');
    if (!el) {
      return;
    }
    el.textContent = message || '';
    if (kind) {
      el.setAttribute('data-kind', kind);
    } else {
      el.removeAttribute('data-kind');
    }
  }

  function setBusy(busy) {
    var list = $('el-list');
    if (list) {
      list.setAttribute('aria-busy', busy ? 'true' : 'false');
    }
  }

  function skeleton() {
    var list = $('el-list');
    if (!list) {
      return;
    }
    list.innerHTML =
      '<div class="el-skeleton" aria-hidden="true"></div>' +
      '<div class="el-skeleton" aria-hidden="true"></div>' +
      '<div class="el-skeleton" aria-hidden="true"></div>';
  }

  function renderEmpty(filter) {
    var list = $('el-list');
    if (!list) {
      return;
    }
    var word = filter === 'closed' ? 'closed' : filter === 'all' ? '' : 'open';
    list.innerHTML =
      '<p class="el-empty">No ' + esc(word ? word + ' ' : '') + 'errors recorded.</p>';
  }

  // What kind of fault this is, in one short word the owner can scan. The
  // relay classifies every report; an older row (before kinds existed) says
  // 'Exception', which is what it would have been.
  var KIND_LABEL = {
    exception: 'Exception',
    rejection: 'Promise',
    resource: 'Asset',
    csp: 'CSP',
    api: 'API',
    network: 'Network',
    console: 'Console',
    handled: 'Refused'
  };

  function kindOf(r) {
    var k = String(r && r.kind ? r.kind : 'exception').toLowerCase();
    return KIND_LABEL[k] ? k : 'exception';
  }

  function rowHtml(r) {
    var closed = r.status === 'closed';
    var by =
      r.closed_by === 'auto' ? 'auto-closed' : r.closed_by === 'owner' ? 'closed by you' : '';
    var closeLabel = closed ? 'Reopen' : 'Close';
    var closeStatus = closed ? 'open' : 'closed';
    var occurrences = Number(r.occurrences) || 1;
    var kind = kindOf(r);
    var meta =
      '<div class="el-meta">' +
      '<span>first ' +
      esc(fmt(r.ts)) +
      '</span>' +
      '<span>last ' +
      esc(fmt(r.last_seen)) +
      '</span>' +
      '<span>' +
      esc(occurrences) +
      (occurrences === 1 ? ' occurrence' : ' occurrences') +
      '</span>' +
      (closed && by
        ? '<span>' + esc(by) + (r.closed_ts ? ' ' + esc(fmt(r.closed_ts)) : '') + '</span>'
        : '') +
      (r.version ? '<span>' + esc(r.version) + '</span>' : '') +
      '</div>';
    return (
      '<article class="el-row" data-id="' +
      esc(r.id) +
      '">' +
      '<div class="el-row-top">' +
      '<span class="el-kind" data-kind="' +
      esc(kind) +
      '">' +
      esc(KIND_LABEL[kind]) +
      '</span>' +
      '<span class="el-page">' +
      esc(r.page) +
      '</span>' +
      '<span class="el-act">' +
      esc(r.action) +
      '</span>' +
      '<span class="el-badge" data-status="' +
      esc(r.status) +
      '">' +
      esc(r.status) +
      '</span>' +
      '</div>' +
      '<p class="el-msg">' +
      esc(r.msg) +
      '</p>' +
      meta +
      '<div class="el-actions">' +
      '<button type="button" class="btn btn-n btn-s" data-el-close="' +
      esc(r.id) +
      '" data-el-target="' +
      closeStatus +
      '">' +
      esc(closeLabel) +
      '</button>' +
      '</div>' +
      '</article>'
    );
  }

  function renderRows(rows) {
    var list = $('el-list');
    if (!list) {
      return;
    }
    if (!rows.length) {
      renderEmpty(state.status);
      return;
    }
    list.innerHTML = rows.map(rowHtml).join('');
  }

  async function load() {
    setBusy(true);
    skeleton();
    status('Loading...', '');
    try {
      var url =
        '/api/errors/list?status=' +
        encodeURIComponent(state.status) +
        '&limit=200' +
        (state.q ? '&q=' + encodeURIComponent(state.q) : '');
      var res = await fetch(url, { credentials: 'same-origin' });
      if (res.status === 404) {
        status('This page is only available to the site owner.', 'err');
        renderEmpty(state.status);
        return;
      }
      var data = await res.json().catch(function () {
        return {};
      });
      if (!res.ok || !data.ok) {
        status((data && data.error) || 'The logbook could not be loaded.', 'err');
        renderEmpty(state.status);
        return;
      }
      renderRows(data.rows || []);
      var counts = data.counts || { open: 0, closed: 0 };
      var count = $('el-count');
      if (count) {
        count.textContent = counts.open + ' open, ' + counts.closed + ' closed on this site.';
      }
      status('', '');
    } catch (e) {
      status('The logbook could not be reached. Try Refresh.', 'err');
      renderEmpty(state.status);
    } finally {
      setBusy(false);
    }
  }

  async function act(id, target) {
    if (!id || (target !== 'closed' && target !== 'open')) {
      return;
    }
    status(target === 'closed' ? 'Closing...' : 'Reopening...', '');
    try {
      var res = await fetch('/api/errors/close', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: id, status: target })
      });
      var data = await res.json().catch(function () {
        return {};
      });
      if (!res.ok || !data.ok) {
        status((data && data.error) || 'The change was refused.', 'err');
        return;
      }
      status(target === 'closed' ? 'Closed.' : 'Reopened.', 'ok');
      load();
    } catch (e) {
      status('The change could not be saved. Try again.', 'err');
    }
  }

  function setFilter(value) {
    state.status = value === 'closed' || value === 'all' ? value : 'open';
    var chips = document.querySelectorAll('[data-el-filter]');
    Array.prototype.forEach.call(chips, function (chip) {
      chip.setAttribute(
        'aria-pressed',
        chip.getAttribute('data-el-filter') === state.status ? 'true' : 'false'
      );
    });
    load();
  }

  document.addEventListener('click', function (event) {
    var t = event.target;
    if (!t || !t.closest) {
      return;
    }
    var filter = t.closest('[data-el-filter]');
    if (filter) {
      setFilter(filter.getAttribute('data-el-filter'));
      return;
    }
    var close = t.closest('[data-el-close]');
    if (close) {
      act(close.getAttribute('data-el-close'), close.getAttribute('data-el-target'));
    }
  });

  var refresh = $('el-refresh');
  if (refresh) {
    refresh.addEventListener('click', load);
  }

  var search = $('el-q');
  if (search) {
    search.addEventListener('input', function () {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () {
        state.q = String(search.value || '')
          .trim()
          .slice(0, 120);
        load();
      }, 300);
    });
  }

  load();
})();
