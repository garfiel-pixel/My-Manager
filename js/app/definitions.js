/* ============================================================
   My MaNaGeR , Definitions Tooltips
   Floating tooltip for data-def elements.
   Extracted from mmgr-app.js.
   ============================================================ */
var MMGR = window.MMGR || {};

(function (ns) {
  'use strict';

  const toggle = document.getElementById('definition-hints');
  let enabled = true;
  try {
    enabled = localStorage.getItem('mmgr_definition_hints') !== 'off';
  } catch (e) {
    /* session only */
  }

  function changeHints(on) {
    enabled = on;
    if (toggle) {
      toggle.checked = on;
    }
    try {
      localStorage.setItem('mmgr_definition_hints', on ? 'on' : 'off');
    } catch (e) {
      /* session only */
    }
    document.getElementById('def-tooltip')?.classList.remove('vis');
    ns.Components.showToast(
      on ? 'Definition popups enabled.' : 'Popups off. Restore them in Definitions.',
      'ok'
    );
  }

  if (toggle) {
    toggle.checked = enabled;
    toggle.addEventListener('change', () => changeHints(toggle.checked));
  }

  document.getElementById('stop-method-hints')?.addEventListener('click', () => {
    changeHints(false);
    ns.App.closeMLC();
  });

  ns.definitionHints = { enabled: () => enabled, set: changeHints };
})(MMGR);

(function (ns) {
  'use strict';

  const U = ns.Utils;

  let _defTipEl = null;
  let _defTipTimer = null;

  function defTipFor(term) {
    if (!ns.Defs || !ns.Defs.DATA) {
      return null;
    }
    const entry = ns.Defs.DATA.find(d => d.term.toLowerCase() === String(term || '').toLowerCase());
    return entry || null;
  }

  function showDefTip(el, term) {
    const entry = defTipFor(term);
    if (!ns.definitionHints.enabled() || !entry) {
      return;
    }
    if (_defTipTimer) {
      clearTimeout(_defTipTimer);
      _defTipTimer = null;
    }
    if (!_defTipEl) {
      _defTipEl = document.createElement('div');
      _defTipEl.id = 'def-tooltip';
      _defTipEl.className = 'def-tooltip';
      _defTipEl.addEventListener('mouseenter', () => clearTimeout(_defTipTimer));
      _defTipEl.addEventListener('mouseleave', hideDefTip);
      _defTipEl.addEventListener('click', e => {
        if (e.target.closest('button')) {
          ns.definitionHints.set(false);
        }
      });
      document.body.appendChild(_defTipEl);
    }
    // UI-WAVE 2026-11-20 B: keep the term + meaning only; the taxonomy group
    // pill (Execution / Scheduling / ...) is noise the owner asked to drop.
    _defTipEl.innerHTML =
      '<button type="button" class="stop-hints">Turn off all definition popups</button><div class="dt-term">' +
      U.escapeHtml(entry.term) +
      '</div>' +
      '<div class="dt-body">' +
      U.escapeHtml(entry.meaning) +
      '</div>';
    _defTipEl.classList.add('vis');
    const r = el.getBoundingClientRect();
    _defTipEl.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 288)) + 'px';
    const h = _defTipEl.offsetHeight;
    _defTipEl.style.top =
      Math.max(8, r.bottom + h + 8 > window.innerHeight ? r.top - h - 6 : r.bottom + 6) + 'px';
  }

  function hideDefTip(event) {
    if (_defTipTimer) {
      clearTimeout(_defTipTimer);
      _defTipTimer = null;
    }
    // Leaving the window dismisses immediately. Inside it, allow time to reach the popup.
    if (!event?.relatedTarget) {
      _defTipEl?.classList.remove('vis');
      return;
    }
    if (_defTipEl) {
      _defTipTimer = setTimeout(() => _defTipEl.classList.remove('vis'), 320);
    }
  }

  ns.AppDefs = {
    defTipFor: defTipFor,
    showDefTip: showDefTip,
    hideDefTip: hideDefTip
  };
})(MMGR);
window.MMGR = MMGR;
