/* Workspace appearance. Device choices are independent from public branding.
   An absent preference follows the owner default, even if the owner changes it. */
(function () {
  'use strict';

  var SKIN_KEY = 'mmgr_skin';
  var DEFAULT_SKIN = 'd1';
  var names = {
    d1: 'Obsidian',
    d2: 'Black Gold',
    d3: 'Titanium',
    d4: 'Carbon',
    c1: 'Vellum',
    c2: 'Departure',
    c3: 'Guild',
    c4: 'Editorial',
    c5: 'Permit',
    c6: 'Bento',
    c7: 'Pegboard',
    c8: 'Classic Obsidian'
  };
  // Preserve the effective appearance once, then let the mode control take over.
  var legacy = {
    obsidian: ['d1', 'dark'],
    departure: ['d2', 'dark'],
    guild: ['d4', 'dark'],
    vellum: ['d2', 'light'],
    editorial: ['d2', 'light'],
    permit: ['d4', 'light'],
    bento: ['d3', 'light'],
    pegboard: ['d3', 'light']
  };

  function valid(v) {
    return Object.prototype.hasOwnProperty.call(names, v);
  }

  function migrate() {
    try {
      var old = localStorage.getItem(SKIN_KEY);
      var mode = localStorage.getItem('mmgr_theme');
      if (Object.prototype.hasOwnProperty.call(legacy, old)) {
        localStorage.setItem('mmgr_theme', legacy[old][1]);
        localStorage.setItem(SKIN_KEY, legacy[old][0]);
      } else if (mode === 'cyan' || mode === 'magenta') {
        if (!valid(old)) {
          localStorage.setItem(SKIN_KEY, mode === 'cyan' ? 'd3' : 'd2');
        }
        localStorage.setItem('mmgr_theme', 'light');
      }
    } catch (e) {
      // Storage can be unavailable in private browsing.
    }
  }
  migrate();
  var temporary = null;
  function read() {
    if (temporary !== null) {
      return temporary;
    }
    try {
      var v = localStorage.getItem(SKIN_KEY);
      return valid(v) ? v : '';
    } catch (e) {
      return '';
    }
  }

  function save(v) {
    if (v && !valid(v)) {
      return;
    }
    try {
      if (v) {
        localStorage.setItem(SKIN_KEY, v);
      } else {
        localStorage.removeItem(SKIN_KEY);
      }
      temporary = null;
    } catch (e) {
      temporary = v;
    }
    refresh();
  }

  var lastEmitted;
  function applySkin(v) {
    var skin = valid(v) ? v : DEFAULT_SKIN;
    document.documentElement.setAttribute('data-skin', skin);
    if (document.body) {
      document.body.setAttribute('data-skin', skin);
    }
    if (lastEmitted !== skin) {
      lastEmitted = skin;
      document.dispatchEvent(
        new CustomEvent('mmgr:skin', { bubbles: true, detail: { skin: skin } })
      );
    }
  }

  function refresh() {
    var choice = read();
    applySkin(choice);
    markSelected(choice);
    var picker = document.getElementById('workspace-skin');
    if (picker) {
      picker.value = choice;
    }
    var status = document.getElementById('skin-status');
    if (status) {
      status.textContent =
        temporary !== null
          ? 'Storage unavailable. Applied for this page only.'
          : choice
            ? names[choice] + ' saved on this device'
            : 'Following default (' + names[DEFAULT_SKIN] + ')';
    }
  }

  if (window.MMGRTheme) {
    window.MMGRTheme.apply();
  }
  // Apply saved skin as early as possible (head script, before paint).
  applySkin(read());

  function modal() {
    return document.getElementById('customize-modal');
  }
  function isOpen() {
    var m = modal();
    return !!m && !m.hasAttribute('hidden');
  }

  var lastFocus = null;

  function markSelected(v) {
    var m = modal();
    if (!m) {
      return;
    }
    var cards = m.querySelectorAll('[data-skin-set]');
    for (var i = 0; i < cards.length; i++) {
      var on = (cards[i].getAttribute('data-skin-set') || '') === (v || '');
      cards[i].classList.toggle('is-selected', on);
      cards[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  function openModal() {
    var m = modal();
    if (!m || isOpen()) {
      return;
    }
    lastFocus = document.activeElement;
    m.removeAttribute('hidden');
    document.body.classList.add('customize-open');
    refresh();
    var f = m.querySelector('[data-customize-focus]') || m.querySelector('.cm-close');
    if (f && f.focus) {
      f.focus();
    }
    document.addEventListener('keydown', onKey, true);
  }

  function closeModal() {
    var m = modal();
    if (!m || !isOpen()) {
      return;
    }
    refresh();
    m.setAttribute('hidden', '');
    document.body.classList.remove('customize-open');
    document.removeEventListener('keydown', onKey, true);
    if (lastFocus && lastFocus.focus) {
      lastFocus.focus();
    }
  }

  function onKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeModal();
      return;
    }
    if (e.key === 'Tab') {
      trapFocus(e);
    }
  }

  function trapFocus(e) {
    var m = modal();
    if (!m) {
      return;
    }
    var f = m.querySelectorAll(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea, [tabindex]:not([tabindex="-1"])'
    );
    if (!f.length) {
      return;
    }
    var first = f[0];
    var last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  function wire() {
    var picker = document.getElementById('workspace-skin');
    if (picker) {
      Object.keys(names).forEach(function (id) {
        picker.add(new Option(names[id], id));
      });
      picker.add(new Option('Use default (' + names[DEFAULT_SKIN] + ')', ''), 0);
      picker.addEventListener('change', function () {
        save(picker.value);
      });
    }
    refresh();
    window.addEventListener('storage', function (e) {
      if (e.key === SKIN_KEY || e.key === null) {
        temporary = null;
        refresh();
      }
    });

    var m = modal();
    if (!m) {
      return;
    }

    // Delegated clicks for open / close / apply.
    document.addEventListener('click', function (e) {
      var open = e.target.closest('[data-customize-open]');
      if (open) {
        e.preventDefault();
        openModal();
        return;
      }

      var close = e.target.closest('[data-customize-close]');
      if (close) {
        e.preventDefault();
        closeModal();
        return;
      }

      // Click on the backdrop (the modal element itself) closes.
      if (isOpen() && e.target === m) {
        closeModal();
        return;
      }

      // Apply a theme (persist + live apply).
      var set = e.target.closest('[data-skin-set]');
      if (set) {
        var v = set.getAttribute('data-skin-set');
        save(v);
        return;
      }
    });

    const template = m.querySelector('[data-skin-preview="d1"]');
    if (template) {
      Object.keys(names)
        .filter(id => id.startsWith('c'))
        .forEach(id => {
          const card = template.cloneNode(true);
          card.dataset.skin = card.dataset.skinPreview = card.dataset.skinSet = id;
          card.setAttribute('aria-label', names[id] + ' - preview and apply');
          card.querySelector('.tp-name').textContent = names[id];
          template.parentElement.appendChild(card);
        });
      markSelected(read());
    }
    // Live hover/focus preview without persisting.
    var cards = m.querySelectorAll('[data-skin-preview]');
    for (var i = 0; i < cards.length; i++) {
      (function (card) {
        var v = card.getAttribute('data-skin-preview');
        function preview() {
          applySkin(v);
        }
        function revert() {
          refresh();
        }
        card.addEventListener('mouseenter', preview);
        card.addEventListener('mouseleave', revert);
        card.addEventListener('focus', preview);
        card.addEventListener('blur', revert);
      })(cards[i]);
    }
  }

  window.MMGR_SKIN = {
    openModal: openModal,
    closeModal: closeModal,
    applySkin: applySkin,
    getSkin: function () {
      return read() || DEFAULT_SKIN;
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wire);
  } else {
    wire();
  }
})();
