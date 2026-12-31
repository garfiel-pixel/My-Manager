/* ============================================================
   My MaNaGeR - Service Worker (MASTER-ACTION-PLAN Rank 4.1)
   ------------------------------------------------------------
   Cache-first app shell: HTML/CSS/JS/sprite cached on install so
   the app loads instantly and works with zero connectivity.
   Everything else (Open-Meteo, optional AI cloud calls, or any
   cross-origin request) is passed through untouched - network
   calls stay circuit-broken at the JS layer, and this worker
   never intercepts them into a stale cache.
   Offline-first is a hard requirement: if a cached asset is
   requested while offline it is served from cache; navigations
   fall back to the cached shell (project.html). The full JSON
   project data lives in localStorage/IndexedDB, not here - this
   worker never touches user data.

   Release ledger: docs/SW-CHANGELOG.md. It lives outside this file
   because the per-release notes had grown to 360 KB of comments,
   and every client that installs the worker was downloading them.
   Bump CACHE below on any shell change; add the why to the ledger.
   ============================================================ */
const CACHE = 'mmgr-shell-v788';

const SHELL = [
  './',
  // HTML pages
  'index.html',
  'reviews.html',
  'verify.html',
  'reset.html',
  'signin.html',
  'team-accept.html',
  'calculator.html',
  'project.html',
  'app.html',
  'admin.html',
  'features.html',
  'about.html',
  'contact.html',
  'privacy.html',
  'terms.html',
  'pricing.html',
  'refund.html',
  'dashboard.html',
  'mymanager-field-guide.html',
  'construction-project-management-software.html',
  'offline-construction-software.html',
  'construction-estimating-software.html',
  'seed-test.html',
  // CSS (minified by build.js; serve.cjs falls back to originals in dev)
  'dist/mmgr.min.css',
  'dist/marketing.min.css',
  'css/mmgr-icons.svg',
  // Images (U-02, 2026-10-30: one icon pack, one coat of arms)
  'favicon.ico',
  'images/mpw-favicon.svg',
  'images/mpw-icon-192.png',
  'images/mpw-icon-512.png',
  'images/mpw-icon-maskable-192.png',
  'images/mpw-icon-maskable-512.png',
  'images/mpw-apple-touch-180.png',
  'images/og-image.png',
  // Data
  'projects-data.js',
  'demo-data.js',
  // The rate book is NOT here (RB-1, 2026-10-25; tightened 2026-11-17). It is
  // a first-party trade secret served ONE rate at a time to a signed-in user
  // (GET /api/ratebook/rate/:id), and the calculator keeps only the ids a line
  // actually used in the Cache API (mmgr-ratebook-v2). Listing it in the shell
  // would publish it to every visitor.
  // PWA
  'manifest.webmanifest',
  'robots.txt',
  'sitemap.xml',
  // Bundled JS (concatenated + minified by build.js)
  'dist/bundle.js', // project.html (55 modules)
  'dist/app-bundle.js', // app.html launcher (7 modules)
  'dist/admin-bundle.js', // admin.html (3 modules)
  'dist/marketing-bundle.js', // marketing pages
  'images/workspace-phone.webp',
  'images/workspace-gantt.webp',
  'images/workspace-dash.webp',
  'images/workspace-kan.webp',
  'images/workspace-risk.webp',
  'images/workspace-wbs.webp',
  'images/workspace-ai.webp',
  // Confirmed-JM regional variants (Kingston Bank Renovation) swapped in by
  // js/marketing.js only when /api/landing-region answers region === 'jm'.
  'images/workspace-phone-jm.webp',
  'images/workspace-gantt-jm.webp',
  'images/workspace-dash-jm.webp',
  'images/workspace-kan-jm.webp',
  'images/workspace-risk-jm.webp',
  'images/workspace-wbs-jm.webp',
  'images/workspace-ai-jm.webp',
  // unbundled modules not in any bundle (loaded by non-project pages)
  'js/mmgr-theme.js',
  'js/mmgr-skin.js',
  // OWNER 2026-11-17: the reader for an uploaded rate book (spreadsheet, Word,
  // PDF, CSV, text). calculator.html loads it as its own script, so it must
  // be precached or the upload path dies with no network.
  'js/book-import.js',
  // OWNER 2026-11-30: the central error relay is loaded by EVERY served page
  // as its first synchronous script, so it must be in the shell or an offline
  // page would 404 its own reporter. It posts to /api/errors/* only, which is
  // network-only and simply queues while offline.
  'js/mmgr-error-relay.js',
  // PERF-1 boot (REFINEMENT-DIRECTIVE-2026-10-24.md): loaded by <script src>
  // on sixteen pages, so it must be precached or the offline shell loses it.
  'js/mmgr-perf-boot.js',
  'js/mmgr-perf.js',
  'js/mmgr-dock.js',
  // AUDIT 2026-10-18 M-5: the keyboard shortcut module. It has its own
  // <script src> on project.html and calculator.html, so it is not in any
  // bundle; listing it here keeps it working with no network.
  'js/mmgr-shortcuts.js',
  'js/mmgr-cloud-dash.js',
  'js/field-tools.js',
  // OWNER 2026-11-06: app.html loads the rail plan bar as its own script
  // (outside the launcher bundle), so it must be precached as well or the
  // offline shell would lose the control.
  'js/mmgr-billing-manage.js',
  // Marketing + utility JS
  'js/marketing.js',
  // S-2 CONSENT (audit 2026-10-18, 8.2): the cookie banner and the choice
  // loader run on every public page. Offline-first means the banner must
  // still appear (and the choice must still be readable) with no network, so
  // the module is in the shell, not fetched on demand.
  'js/consent.js',
  // 2026-11-24: the Clarity loader runs on every public page next to the
  // banner. Offline it finds no consent and no network, so it does nothing -
  // but it must be present or the tag's stub never exists on a cold offline
  // open after the visitor accepted online.
  'js/mmgr-clarity.js',
  // RBAC sprint 2: the invitation landing page reads the token from its path
  // and posts it once. It is loaded by team-accept.html only, so it is not in
  // any bundle; the page must survive a cold offline open with a clear error
  // rather than a blank screen.
  'js/team-accept.js',
  'js/reviews.js',
  'js/verify.js',
  'js/reset.js',
  'js/calculator-page.js',
  // OWNER 2026-11-29: calculator.html now loads utils standalone for the
  // shared MMGR.Progress readout, so the offline shell must carry that copy
  // too (it is otherwise only inside the hashed bundles).
  'js/mmgr-utils.js',
  'js/calc-ai.js',
  // T-15 (UI-IA-AND-MCP 2026-11-11): the search palette. It rides the project,
  // launcher and admin bundles, and calculator.html loads it standalone, so
  // the offline shell must carry the copy the calculator tag points at.
  'js/app/search.js',
  // T-25 (2026-11-12): the admin MCP panel module, cached for offline admin.
  'js/app/mcp-admin.js',
  // UI-1 (REFINEMENT-DIRECTIVE-2026-10-24): the owned listbox that replaces the
  // native popup on the two long trade lists. Loaded by <script src> on
  // calculator.html, so it is not in any bundle; offline-first means the trade
  // picker must keep working with no network.
  'js/mmgr-combobox.js',
  // C4: the vendored spreadsheet writer. It sits beside calculator-page.js so
  // the Spreadsheet action still works with no network.
  'js/xlsx-lite.js'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches
      .open(CACHE)
      .then(function (cache) {
        return cache.addAll(SHELL).catch(function () {
          // A single missing asset must not fail the whole install — the
          // worker still activates with what cached successfully.
        });
      })
      .then(function () {
        return self.skipWaiting();
      })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches
      .keys()
      .then(function (keys) {
        return Promise.all(
          keys
            .filter(function (k) {
              return k !== CACHE;
            })
            .map(function (k) {
              return caches.delete(k);
            })
        );
      })
      .then(function () {
        return self.clients.claim();
      })
  );
});

// S-2 CONSENT GATE (audit 2026-10-18, 8.2). The Worker's
// Content-Security-Policy carries the analytics host ONLY for a visitor
// whose consent cookie allows it, so that policy is a PER REQUEST decision.
// A copy this worker keeps is not a fresh decision about this visitor: it
// was computed for whoever fetched it first, and the HTML the edge served
// already carries the beacon script tag inside it. Serving such a copy
// would hand one visitor another visitor's permission - and the beacon
// would run from the browser's own cache. Measured live 2026-10-21: with
// the app page cached while the choice was current, an aged-out choice
// still ran the beacon.
//
// So every copy taken from the cache is served WITHOUT the analytics host.
// The live path is untouched: the network-first branch returns the Worker's
// own response, which carries the policy the Worker computed for THIS
// request. Only the offline/fallback copies lose the host, and that is the
// safe direction - a cached page is not the server's live word on consent.
const ANALYTICS_HOST = 'https://static.cloudflareinsights.com';

function withoutAnalyticsHost(res) {
  if (!res) return res;
  try {
    const csp = res.headers.get('Content-Security-Policy');
    if (!csp || csp.indexOf(ANALYTICS_HOST) === -1) return res;
    const headers = new Headers(res.headers);
    headers.set(
      'Content-Security-Policy',
      csp
        .split(ANALYTICS_HOST)
        .join('')
        .replace(/\s{2,}/g, ' ')
        .trim()
    );
    return new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers: headers
    });
  } catch (e) {
    return res;
  }
}

// 2026-11-24: internal links are extensionless now (/about, /features) while
// the offline shell stores the files by their real names (about.html). The
// Worker rewrites one to the other online; offline there is no Worker, so the
// navigation fallback has to do it or a cached page's own nav would land the
// visitor on the app shell instead of the page they asked for.
function cachedPage(req) {
  var url = new URL(req.url);
  var p = url.pathname.replace(/^\//, '');
  var candidates;
  if (!p) {
    candidates = ['index.html'];
  } else if (/\/$/.test(p)) {
    candidates = [p + 'index.html'];
  } else if (/\.[a-z0-9]+$/i.test(p)) {
    candidates = [];
  } else {
    candidates = [p, p + '.html'];
  }
  return candidates.reduce(function (chain, key) {
    return chain.then(function (found) {
      if (found) return found;
      return caches.match(key);
    });
  }, Promise.resolve(undefined));
}

self.addEventListener('fetch', function (e) {
  const req = e.request;
  const url = new URL(req.url);

  // Never intercept cross-origin (Open-Meteo, AI cloud endpoints, etc.) —
  // those stay live-network, circuit-broken by the app, never cached here.
  if (url.origin !== self.location.origin) return;

  // Skip non-GET and any request the app explicitly wants fresh.
  if (req.method !== 'GET') return;

  // GOOGLE-OPERATOR-IDENTITY-v1: NEVER intercept the auth API. /api/auth/me
  // (a same-origin GET) must hit the Worker live every time — caching its
  // response would serve stale signed-in/out state after logout or expiry.
  if (url.pathname.indexOf('/api/') === 0) return;

  // HTML navigations: network-first, cached shell as offline fallback.
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then(function (res) {
          const copy = res.clone();
          caches.open(CACHE).then(function (cache) {
            cache.put(req, copy);
          });
          return res;
        })
        .catch(function () {
          // Offline (or the network failed): serve the cached shell, but
          // never with the analytics host - see withoutAnalyticsHost above.
          return caches.match(req).then(function (hit) {
            if (hit) return withoutAnalyticsHost(hit);
            return cachedPage(req).then(function (page) {
              if (page) return withoutAnalyticsHost(page);
              return caches.match('project.html').then(function (fallback) {
                return withoutAnalyticsHost(fallback);
              });
            });
          });
        })
    );
    return;
  }

  // Static assets: cache-first.
  e.respondWith(
    caches.match(req).then(function (hit) {
      if (hit) return hit;
      return fetch(req)
        .then(function (res) {
          if (res && res.ok && (res.type === 'basic' || res.type === 'cors')) {
            const copy = res.clone();
            caches.open(CACHE).then(function (cache) {
              cache.put(req, copy);
            });
          }
          return res;
        })
        .catch(function () {
          // Same rule as the navigation fallback: a cached page is not the
          // server's live word on consent, so the analytics host goes.
          return caches.match('project.html').then(function (fallback) {
            return withoutAnalyticsHost(fallback);
          });
        });
    })
  );
});
