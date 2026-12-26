/* ============================================================
   PPC OPERATOR CONSOLE
   ------------------------------------------------------------
   Loads after js/operator.js and paints the PPC applicants section
   inside the owner-only /operator page. Every request relies on the
   owner session cookie; no admin token is needed for these reads.
   The server answers a real 404 to anyone else.
   ============================================================ */

(function () {
  'use strict';

  var rows = [];
  var selectedId = null;
  var detail = null;

  var TRACK_LABEL = {
    A: 'GOJEP only',
    B: 'TCC or TCL',
    C: 'Goods and Services',
    D: 'Works',
    E: 'Consultant'
  };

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

  function status(message, kind) {
    var el = $('op-ppc-status');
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

  // A refusal is a blocked action, not a crash: report it so the owner
  // logbook shows the operator flow that refused, and auto-close it the
  // moment the same action succeeds on this device.
  function reportHandled(message, action) {
    try {
      if (window.MMGR && typeof window.MMGR.reportHandled === 'function') {
        window.MMGR.reportHandled(message, action);
      }
    } catch (e) {
      /* the logbook never breaks the page that reports to it */
    }
  }

  function reportSuccess(action) {
    try {
      if (window.MMGR && typeof window.MMGR.reportSuccess === 'function') {
        window.MMGR.reportSuccess(action);
      }
    } catch (e) {
      /* the logbook never breaks the page that reports to it */
    }
  }

  function api(path, options) {
    var opts = options || {};
    return fetch(path, {
      method: opts.method || 'GET',
      credentials: 'same-origin',
      headers: Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {}),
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

  function fmt(value) {
    if (!value) {
      return '';
    }
    var d = new Date(value);
    if (isNaN(d.getTime())) {
      return String(value);
    }
    return d.toLocaleString();
  }

  function rel(value) {
    if (!value) {
      return '';
    }
    var d = new Date(value).getTime();
    if (isNaN(d)) {
      return '';
    }
    var mins = Math.round((Date.now() - d) / 60000);
    if (mins < 1) {
      return 'just now';
    }
    if (mins < 60) {
      return mins + ' min ago';
    }
    var hours = Math.round(mins / 60);
    if (hours < 24) {
      return hours + ' h ago';
    }
    var days = Math.round(hours / 24);
    return days + ' d ago';
  }

  function pathLabel(track, grade) {
    return (TRACK_LABEL[track] || track) + (track === 'D' && grade ? ' Grade ' + grade : '');
  }

  function counts() {
    var now = Date.now();
    var today = new Date().toDateString();
    var week = now - 7 * 86400000;
    var out = { today: 0, week: 0, stalled: 0, help: 0 };
    rows.forEach(function (r) {
      var updated = new Date(r.updatedAt).getTime();
      if (new Date(r.updatedAt).toDateString() === today) {
        out.today += 1;
      }
      if (updated >= week) {
        out.week += 1;
      }
      if (r.stalledDays >= 14) {
        out.stalled += 1;
      }
      out.help += r.helpOpen || 0;
    });
    return out;
  }

  function renderCounts() {
    var host = $('op-ppc-counts');
    if (!host) {
      return;
    }
    var c = counts();
    host.innerHTML =
      '<div class="op-ppc-count"><strong>' +
      esc(c.today) +
      '</strong><span>Active today</span></div>' +
      '<div class="op-ppc-count"><strong>' +
      esc(c.week) +
      '</strong><span>Active this week</span></div>' +
      '<div class="op-ppc-count"><strong>' +
      esc(c.stalled) +
      '</strong><span>Stalled 14+ days</span></div>' +
      '<div class="op-ppc-count"><strong>' +
      esc(c.help) +
      '</strong><span>Open help requests</span></div>';
  }

  function visibleRows() {
    var track = ($('op-ppc-track') || {}).value || '';
    var helpOnly = !!($('op-ppc-help-filter') || {}).checked;
    var stalledOnly = !!($('op-ppc-stalled-filter') || {}).checked;
    return rows.filter(function (r) {
      if (track && r.track !== track) {
        return false;
      }
      if (helpOnly && !r.helpOpen) {
        return false;
      }
      if (stalledOnly && r.stalledDays < 14) {
        return false;
      }
      return true;
    });
  }

  function renderList() {
    var host = $('op-ppc-list');
    if (!host) {
      return;
    }
    var list = visibleRows();
    if (!list.length) {
      host.innerHTML = '<p class="op-empty">No applicants match this filter yet.</p>';
      return;
    }
    host.innerHTML =
      '<div class="op-ppc-wrap"><table class="op-ppc-table"><thead><tr>' +
      '<th scope="col">Applicant</th><th scope="col">Path</th><th scope="col">Phase</th>' +
      '<th scope="col">Progress</th><th scope="col">Last active</th><th scope="col">Help</th><th scope="col"></th>' +
      '</tr></thead><tbody>' +
      list
        .map(function (r) {
          return (
            '<tr data-open="' +
            esc(r.id) +
            '"><td><span class="op-ppc-name">' +
            esc(r.displayName) +
            '</span><span class="op-ppc-sub">' +
            esc(r.shortCode) +
            (r.startup ? ' · startup' : '') +
            '</span></td><td>' +
            esc(pathLabel(r.track, r.grade)) +
            '</td><td>' +
            esc(r.currentPhaseNumber + '. ' + r.currentPhaseTitle) +
            '</td><td>' +
            esc(r.percent + '% · ' + r.phasesDone + ' of ' + r.phasesTotal + ' phases') +
            '</td><td><span title="' +
            esc(fmt(r.updatedAt)) +
            '">' +
            esc(rel(r.updatedAt)) +
            '</span></td><td>' +
            (r.helpOpen
              ? '<span class="op-ppc-badge help">' + esc(r.helpOpen) + ' open</span>'
              : '<span class="op-ppc-badge">none</span>') +
            '</td><td><button type="button" class="btn btn-o btn-s" data-open="' +
            esc(r.id) +
            '">Open</button></td></tr>'
          );
        })
        .join('') +
      '</tbody></table></div>';
  }

  function loadList(quiet) {
    if (!quiet) {
      status('Loading applicants...', '');
    }
    return api('/api/ppc/operator/applicants')
      .then(function (result) {
        if (!result.ok) {
          var why =
            result.status === 404
              ? 'PPC storage is not available yet. Apply migration 0045.'
              : (result.data && result.data.error) || 'Could not load applicants.';
          status(why, 'err');
          reportHandled(why + ' (HTTP ' + result.status + ')', 'operator:ppc-list');
          return false;
        }
        rows = result.data.applicants || [];
        renderCounts();
        renderList();
        if (!quiet) {
          status(rows.length + ' applicant(s) loaded.', 'ok');
        }
        reportSuccess('operator:ppc-list');
        return true;
      })
      .catch(function () {
        status('The PPC API is unreachable on this host.', 'err');
        return false;
      });
  }

  var HOLDING_LABEL = {
    gojep: 'Activated GOJEP account',
    tcc: 'Current TCC or TCL',
    coj: 'COJ registration and status letter',
    declarations: 'Declaration Forms 1 and 2 signed'
  };

  function holdingsHtml(applicant) {
    var keys = Object.keys(applicant.holdings || {});
    var on = keys.filter(function (k) {
      return applicant.holdings[k];
    });
    if (!on.length) {
      return '<p class="op-empty">No holdings recorded at intake.</p>';
    }
    return (
      '<ul class="op-ppc-notes">' +
      on
        .map(function (k) {
          return '<li class="op-ppc-note">' + esc(HOLDING_LABEL[k] || k) + '</li>';
        })
        .join('') +
      '</ul>'
    );
  }

  function phasesHtml(data) {
    return (data.phases || [])
      .map(function (phase) {
        return (
          '<section class="op-ppc-phase"><h4>Phase ' +
          esc(phase.order) +
          ': ' +
          esc(phase.title) +
          (phase.done ? ' <span class="op-ppc-badge done">complete</span>' : '') +
          '</h4>' +
          (phase.items || [])
            .map(function (item) {
              return (
                '<label class="op-ppc-item"><input type="checkbox" data-item="' +
                esc(item.id) +
                '"' +
                (item.checked ? ' checked' : '') +
                '><span>' +
                esc(item.title) +
                (item.autoSatisfied
                  ? '<small>Pre-marked from intake holdings. Untick only if the evidence is not current.</small>'
                  : '') +
                (item.condition ? '<small>' + esc(item.condition) + '</small>' : '') +
                '</span></label>'
              );
            })
            .join('') +
          '</section>'
        );
      })
      .join('');
  }

  function helpHtml(data) {
    if (!data.help || !data.help.length) {
      return '<p class="op-empty">No help requests.</p>';
    }
    return data.help
      .map(function (h) {
        return (
          '<div class="op-ppc-note"><strong>' +
          esc(h.status) +
          '</strong> · ' +
          esc(fmt(h.createdAt)) +
          '<div>' +
          esc(h.message) +
          '</div><small>Reply to: ' +
          esc(h.contact || 'not given') +
          (h.phaseId ? ' · phase ' + esc(h.phaseId) : '') +
          '</small></div>'
        );
      })
      .join('');
  }

  function notesHtml(data) {
    if (!data.notes || !data.notes.length) {
      return '<p class="op-empty">No notes yet.</p>';
    }
    return data.notes
      .map(function (n) {
        return (
          '<div class="op-ppc-note"><time>' +
          esc(fmt(n.createdAt)) +
          '</time>' +
          esc(n.body) +
          '</div>'
        );
      })
      .join('');
  }

  function timelineHtml(data) {
    if (!data.events || !data.events.length) {
      return '<p class="op-empty">No events yet.</p>';
    }
    var events = data.events.slice().reverse();
    return events
      .slice(0, 60)
      .map(function (e) {
        var label = e.type;
        var extra = '';
        if (e.detail && e.detail.reason) {
          extra = ' · ' + e.detail.reason;
        } else if (e.detail && e.detail.title) {
          extra = ' · ' + e.detail.title;
        } else if (e.detail && e.detail.status) {
          extra = ' · ' + e.detail.status;
        }
        return (
          '<div class="op-ppc-note"><time>' +
          esc(fmt(e.createdAt)) +
          '</time>' +
          esc(e.actor + ' · ' + label + extra) +
          '</div>'
        );
      })
      .join('');
  }

  function gradeForm(data) {
    var a = data.applicant;
    if (a.track !== 'D') {
      return '<p class="op-empty">This path has no Works grade. Change the path only if the applicant genuinely needs a different route.</p>';
    }
    var grades = ['1', '2', '3', '4', '5']
      .map(function (g) {
        return (
          '<option value="' +
          g +
          '"' +
          (a.track === 'D' && a.grade === g ? ' selected' : '') +
          '>Grade ' +
          g +
          '</option>'
        );
      })
      .join('');
    return (
      '<div class="op-ppc-form"><label for="op-ppc-grade">Works grade</label>' +
      '<select id="op-ppc-grade">' +
      grades +
      '</select><label for="op-ppc-grade-reason">Reason for the change</label>' +
      '<input id="op-ppc-grade-reason" type="text" maxlength="500" placeholder="Why the grade or path changed">' +
      '<button type="button" class="btn btn-o btn-s" data-action="grade">Apply grade</button></div>'
    );
  }

  function renderDetail() {
    var host = $('op-ppc-detail');
    if (!host) {
      return;
    }
    if (!detail) {
      host.hidden = true;
      host.innerHTML = '';
      return;
    }
    var a = detail.applicant;
    var p = detail.progress || {};
    host.hidden = false;
    host.innerHTML =
      '<div class="op-ppc-detail-head"><h3>' +
      esc(a.displayName) +
      '</h3><p class="op-meta">' +
      esc(a.shortCode) +
      ' · ' +
      esc(pathLabel(a.track, a.grade)) +
      ' · ' +
      esc(a.status) +
      ' · updated ' +
      esc(fmt(a.updatedAt)) +
      '</p><div class="op-ppc-actions">' +
      '<button type="button" class="btn btn-o btn-s" data-action="status" data-status="contacted">Mark contacted</button>' +
      '<button type="button" class="btn btn-o btn-s" data-action="status" data-status="resolved">Mark resolved</button>' +
      '<button type="button" class="btn btn-d btn-s" data-action="status" data-status="archived">Archive</button>' +
      '<button type="button" class="btn btn-o btn-s" data-action="copy">Copy summary</button>' +
      '<button type="button" class="btn btn-o btn-s" data-action="close">Close</button>' +
      '</div></div>' +
      '<p class="op-meta">' +
      esc(
        p.done +
          ' of ' +
          p.total +
          ' items, ' +
          p.phasesDone +
          ' of ' +
          p.phasesTotal +
          ' phases, ' +
          p.percent +
          '%'
      ) +
      ' · created ' +
      esc(fmt(a.createdAt)) +
      '</p>' +
      '<div class="op-ppc-cols"><div>' +
      '<h4>Checklist</h4>' +
      phasesHtml(detail) +
      '<h4>Change grade</h4>' +
      gradeForm(detail) +
      '</div><div>' +
      '<h4>Intake</h4>' +
      holdingsHtml(a) +
      (a.holdingsMeta && a.holdingsMeta.tccExpiry
        ? '<p class="op-meta">TCC expiry entered: ' + esc(a.holdingsMeta.tccExpiry) + '</p>'
        : '') +
      '<h4>Help requests</h4>' +
      helpHtml(detail) +
      '<h4>Private notes</h4>' +
      '<div class="op-ppc-form"><label for="op-ppc-note">Add a note</label>' +
      '<textarea id="op-ppc-note" maxlength="2000" rows="3"></textarea>' +
      '<button type="button" class="btn btn-o btn-s" data-action="note">Save note</button></div>' +
      notesHtml(detail) +
      '<h4>Timeline</h4>' +
      timelineHtml(detail) +
      '</div></div>';
  }

  function openDetail(id, quiet) {
    selectedId = id;
    if (!quiet) {
      status('Opening applicant...', '');
    }
    return api('/api/ppc/operator/applicants/' + encodeURIComponent(id))
      .then(function (result) {
        if (!result.ok) {
          var why = (result.data && result.data.error) || 'Could not open that applicant.';
          status(why, 'err');
          reportHandled(why + ' (HTTP ' + result.status + ')', 'operator:ppc-detail');
          return false;
        }
        detail = result.data;
        renderDetail();
        if (!quiet) {
          status('', '');
        }
        reportSuccess('operator:ppc-detail');
        var host = $('op-ppc-detail');
        if (host && host.scrollIntoView) {
          host.scrollIntoView({ block: 'start', behavior: 'smooth' });
        }
        return true;
      })
      .catch(function () {
        status('The PPC API is unreachable on this host.', 'err');
        return false;
      });
  }

  function refreshAfterAction(message, kind) {
    return loadList(true)
      .then(function (listed) {
        if (!listed) {
          return false;
        }
        if (!selectedId) {
          return true;
        }
        return openDetail(selectedId, true);
      })
      .then(function (ok) {
        if (ok && message) {
          status(message, kind || 'ok');
        }
        return ok;
      });
  }

  function setStatus(next) {
    if (!selectedId) {
      return;
    }
    var label =
      next === 'archived'
        ? 'Archive this applicant? They disappear from the default list.'
        : next === 'resolved'
          ? 'Mark this applicant resolved? Open help requests are closed.'
          : 'Mark this applicant contacted? Open help requests are closed.';
    if (!window.confirm(label)) {
      return;
    }
    api('/api/ppc/operator/applicants/' + encodeURIComponent(selectedId) + '/status', {
      method: 'POST',
      body: { status: next }
    })
      .then(function (result) {
        if (!result.ok) {
          var why = (result.data && result.data.error) || 'The change was refused.';
          status(why, 'err');
          reportHandled(why + ' (HTTP ' + result.status + ')', 'operator:ppc-status');
          return;
        }
        reportSuccess('operator:ppc-status');
        return refreshAfterAction('Applicant marked ' + next + '.', 'ok');
      })
      .catch(function () {
        status('The PPC API is unreachable on this host.', 'err');
      });
  }

  function saveNote() {
    var area = $('op-ppc-note');
    var body = area ? area.value.trim() : '';
    if (!body) {
      status('Write the note first.', 'err');
      reportHandled('note refused: empty note', 'operator:ppc-note');
      return;
    }
    api('/api/ppc/operator/applicants/' + encodeURIComponent(selectedId) + '/note', {
      method: 'POST',
      body: { body: body }
    })
      .then(function (result) {
        if (!result.ok) {
          var why = (result.data && result.data.error) || 'The note was refused.';
          status(why, 'err');
          reportHandled(why + ' (HTTP ' + result.status + ')', 'operator:ppc-note');
          return;
        }
        reportSuccess('operator:ppc-note');
        return refreshAfterAction('Note saved.', 'ok');
      })
      .catch(function () {
        status('The PPC API is unreachable on this host.', 'err');
      });
  }

  function changeItem(input) {
    if (!selectedId) {
      return;
    }
    var itemId = input.getAttribute('data-item');
    var checked = input.checked;
    var reason = window.prompt(
      'Why are you ' +
        (checked ? 'ticking' : 'unticking') +
        ' this item? The applicant sees this reason.',
      ''
    );
    if (!reason || !reason.trim()) {
      input.checked = !checked;
      return;
    }
    api('/api/ppc/operator/applicants/' + encodeURIComponent(selectedId) + '/item', {
      method: 'POST',
      body: { itemId: itemId, checked: checked, reason: reason.trim() }
    })
      .then(function (result) {
        if (!result.ok) {
          input.checked = !checked;
          var why = (result.data && result.data.error) || 'The change was refused.';
          status(why, 'err');
          reportHandled(why + ' (HTTP ' + result.status + ')', 'operator:ppc-item');
          return;
        }
        reportSuccess('operator:ppc-item');
        return refreshAfterAction('Item updated and the applicant will see the reason.', 'ok');
      })
      .catch(function () {
        input.checked = !checked;
        status('The PPC API is unreachable on this host.', 'err');
      });
  }

  function changeGrade() {
    if (!selectedId || !detail) {
      return;
    }
    var gradeEl = $('op-ppc-grade');
    var reasonEl = $('op-ppc-grade-reason');
    var grade = gradeEl ? gradeEl.value : '';
    var reason = reasonEl ? reasonEl.value.trim() : '';
    if (!reason) {
      status('Record why the grade changed.', 'err');
      reportHandled('grade change refused: no reason recorded', 'operator:ppc-grade');
      return;
    }
    api('/api/ppc/operator/applicants/' + encodeURIComponent(selectedId) + '/grade', {
      method: 'POST',
      body: { track: detail.applicant.track, grade: grade, reason: reason }
    })
      .then(function (result) {
        if (!result.ok) {
          var why = (result.data && result.data.error) || 'The change was refused.';
          status(why, 'err');
          reportHandled(why + ' (HTTP ' + result.status + ')', 'operator:ppc-grade');
          return;
        }
        reportSuccess('operator:ppc-grade');
        return refreshAfterAction(
          'Grade changed. The applicant sees the reason on their next load.',
          'ok'
        );
      })
      .catch(function () {
        status('The PPC API is unreachable on this host.', 'err');
      });
  }

  function copySummary() {
    if (!detail) {
      return;
    }
    var a = detail.applicant;
    var p = detail.progress || {};
    var outstanding = [];
    (detail.phases || []).forEach(function (phase) {
      (phase.items || []).forEach(function (item) {
        if (!item.checked) {
          outstanding.push('- Phase ' + phase.order + ': ' + item.title);
        }
      });
    });
    var current = (detail.phases || []).filter(function (ph) {
      return !ph.done;
    })[0];
    var text =
      'PPC applicant\n' +
      'Name: ' +
      a.displayName +
      '\nCode: ' +
      a.shortCode +
      '\nPath: ' +
      pathLabel(a.track, a.grade) +
      '\nProgress: ' +
      p.phasesDone +
      ' of ' +
      p.phasesTotal +
      ' phases, ' +
      p.percent +
      '%' +
      '\nCurrent phase: ' +
      (current ? current.title : 'All phases complete') +
      '\nOutstanding:\n' +
      (outstanding.length ? outstanding.join('\n') : '- None') +
      '\nLast active: ' +
      fmt(a.updatedAt);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        function () {
          status('Summary copied.', 'ok');
          reportSuccess('operator:ppc-copy');
        },
        function () {
          status('Copy failed. Select the applicant name and copy manually.', 'err');
          reportHandled('copy refused: clipboard write failed', 'operator:ppc-copy');
        }
      );
    } else {
      status('Copy is not available in this browser.', 'err');
      reportHandled('copy refused: clipboard unavailable', 'operator:ppc-copy');
    }
  }

  function loadVersions() {
    var host = $('op-ppc-versions');
    if (!host) {
      return;
    }
    api('/api/ppc/operator/content')
      .then(function (result) {
        if (!result.ok) {
          host.innerHTML = '<p class="op-empty">Content versions could not be loaded.</p>';
          reportHandled(
            'content versions load refused (HTTP ' + result.status + ')',
            'operator:ppc-versions'
          );
          return;
        }
        reportSuccess('operator:ppc-versions');
        var versions = result.data.versions || [];
        if (!versions.length) {
          host.innerHTML = '<p class="op-empty">No version published yet.</p>';
          return;
        }
        host.innerHTML = versions
          .map(function (v) {
            return (
              '<div class="op-ppc-note"><strong>' +
              esc(v.version) +
              '</strong> · verified ' +
              esc(v.verifiedOn) +
              ' · published ' +
              esc(fmt(v.publishedAt)) +
              (v.notes ? ' · ' + esc(v.notes) : '') +
              '</div>'
            );
          })
          .join('');
      })
      .catch(function () {
        host.innerHTML = '<p class="op-empty">Content versions could not be loaded.</p>';
      });
  }

  function publishVersion() {
    var version = ($('op-ppc-version') || {}).value || '';
    var verified = ($('op-ppc-verified') || {}).value || '';
    var notes = ($('op-ppc-version-notes') || {}).value || '';
    var statusEl = $('op-ppc-content-status');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(version) || !/^\d{4}-\d{2}-\d{2}$/.test(verified)) {
      if (statusEl) {
        statusEl.textContent = 'Use dates in the form 2026-12-01.';
        statusEl.setAttribute('data-kind', 'err');
      }
      reportHandled('publish refused: dates must be YYYY-MM-DD', 'operator:ppc-publish');
      return;
    }
    api('/api/ppc/operator/content', {
      method: 'POST',
      body: { version: version, verifiedOn: verified, notes: notes }
    })
      .then(function (result) {
        if (statusEl) {
          statusEl.textContent = result.ok
            ? 'Version published. New visits show the update banner.'
            : (result.data && result.data.error) || 'The version was not published.';
          statusEl.setAttribute('data-kind', result.ok ? 'ok' : 'err');
        }
        if (result.ok) {
          reportSuccess('operator:ppc-publish');
          loadVersions();
        } else {
          reportHandled(
            ((result.data && result.data.error) || 'The version was not published.') +
              ' (HTTP ' +
              result.status +
              ')',
            'operator:ppc-publish'
          );
        }
      })
      .catch(function () {
        if (statusEl) {
          statusEl.textContent = 'The PPC API is unreachable on this host.';
          statusEl.setAttribute('data-kind', 'err');
        }
      });
  }

  function bind() {
    var list = $('op-ppc-list');
    if (list) {
      list.addEventListener('click', function (event) {
        var target = event.target.closest('[data-open]');
        if (target) {
          openDetail(target.getAttribute('data-open'));
        }
      });
    }
    var refresh = $('op-ppc-refresh');
    if (refresh) {
      refresh.addEventListener('click', function () {
        loadList();
      });
    }
    var track = $('op-ppc-track');
    if (track) {
      track.addEventListener('change', renderList);
    }
    var help = $('op-ppc-help-filter');
    if (help) {
      help.addEventListener('change', renderList);
    }
    var stalled = $('op-ppc-stalled-filter');
    if (stalled) {
      stalled.addEventListener('change', renderList);
    }
    var host = $('op-ppc-detail');
    if (host) {
      host.addEventListener('click', function (event) {
        var action = event.target.closest('[data-action]');
        if (!action) {
          return;
        }
        var name = action.getAttribute('data-action');
        if (name === 'status') {
          setStatus(action.getAttribute('data-status'));
        } else if (name === 'note') {
          saveNote();
        } else if (name === 'grade') {
          changeGrade();
        } else if (name === 'copy') {
          copySummary();
        } else if (name === 'close') {
          selectedId = null;
          detail = null;
          renderDetail();
        }
      });
      host.addEventListener('change', function (event) {
        if (event.target && event.target.getAttribute('data-item')) {
          changeItem(event.target);
        }
      });
    }
  }

  var publish = $('op-ppc-publish');
  if (publish) {
    publish.addEventListener('click', publishVersion);
  }

  document.addEventListener('mmgr:operator-ready', function () {
    loadList();
    loadVersions();
  });
  bind();
})();
