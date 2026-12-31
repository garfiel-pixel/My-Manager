/* ============================================================
   PPC TOOL PAGES
   ------------------------------------------------------------
   Server-rendered shells for:
     /tools                    hub
     /tools/ppc                intake + checklist
     /tools/ppc/apply          same checklist, deep link
     /tools/ppc/summary        printable plan summary

   The phase copy is not here. It comes from src/ppc/content.js and
   travels to the browser as a JSON data block. No inline script, so
   the CSP hash list does not change.
   ============================================================ */

import { contentPayload, HOLDINGS, GRADES, GRADE_ORDER, feeLabel, feeShort } from './content.js';

function esc(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const ICON = {
  mark: '<svg class="ppc-mark" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 12h6"/><path d="M9 16h6"/></svg>',
  clock:
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v4l3 2"/></svg>',
  check:
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
  print:
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>',
  copy: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
  help: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 4 2c-.8.6-1.5 1.1-1.5 2.2"/><path d="M12 17h.01"/></svg>',
  arrow:
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>',
  tools:
    '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 21v-7"/><path d="M4 10V3"/><path d="M12 21v-9"/><path d="M12 8V3"/><path d="M20 21v-5"/><path d="M20 12V3"/><path d="M1 14h6"/><path d="M9 8h6"/><path d="M17 16h6"/></svg>'
};

function head(title, description, canonical, extra) {
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>' +
    esc(title) +
    '</title>' +
    '<meta name="description" content="' +
    esc(description) +
    '">' +
    '<link rel="canonical" href="https://mymanagerworkspace.com' +
    esc(canonical) +
    '">' +
    '<meta name="theme-color" content="#F5EFE6">' +
    '<meta property="og:type" content="article">' +
    '<meta property="og:title" content="' +
    esc(title) +
    '">' +
    '<meta property="og:description" content="' +
    esc(description) +
    '">' +
    '<meta property="og:url" content="https://mymanagerworkspace.com' +
    esc(canonical) +
    '">' +
    '<link rel="icon" href="/favicon.ico" sizes="48x48">' +
    '<link rel="icon" type="image/svg+xml" href="/images/mpw-favicon.svg">' +
    '<link rel="stylesheet" href="/css/ppc.css?v=4">' +
    (extra || '') +
    '</head>'
  );
}

function topbar(current) {
  return (
    '<a class="ppc-skip" href="#ppc-main">Skip to the content</a>' +
    '<header class="ppc-top">' +
    '<div class="ppc-top-in">' +
    '<a class="ppc-brand" href="/">' +
    ICON.mark +
    '<span><strong>My MaNaGeR</strong><small>Workspace tools</small></span>' +
    '</a>' +
    '<nav class="ppc-nav" aria-label="Tools">' +
    '<a href="/tools"' +
    (current === 'hub' ? ' aria-current="page"' : '') +
    '>All tools</a>' +
    '<a href="/tools/ppc"' +
    (current === 'tool' ? ' aria-current="page"' : '') +
    '>PPC and GOJEP</a>' +
    '</nav>' +
    '</div>' +
    '</header>'
  );
}

function footer(meta) {
  return (
    '<footer class="ppc-foot">' +
    '<div class="ppc-foot-in">' +
    '<p><strong>My MaNaGeR</strong> keeps your plan on this device and saves a copy for the operator so they can open your file when you ask for help. Nothing else is uploaded.</p>' +
    '<p>Statutory figures checked ' +
    esc(meta.verifiedOn) +
    '. PPC fees, thresholds and validity windows change without notice. Confirm the current amounts on gojep.gov.jm and with the Public Procurement Commission.</p>' +
    '<p class="ppc-foot-links"><a href="/contact">Contact</a><span aria-hidden="true">/</span><a href="/privacy">Privacy</a><span aria-hidden="true">/</span><a href="/tools">All tools</a></p>' +
    '</div>' +
    '</footer>'
  );
}

function dataBlock() {
  const payload = contentPayload();
  const json = JSON.stringify(payload).replace(/</g, '\\u003c');
  return '<script type="application/json" id="ppc-content">' + json + '</script>';
}

const fieldCards = [
  [
    'Diagonal',
    'Check a rectangular layout for square using its corner-to-corner distance.',
    'M3 4h18v16H3z M3 20 21 4'
  ],
  [
    'Gradient',
    'Convert a rise and horizontal run into a percentage slope.',
    'M2 19 22 5v14z M12 19a10 10 0 0 0-2-5'
  ],
  [
    'Rise from grade',
    'Find the height change needed over a run at a given grade.',
    'M2 20h20M2 18 15 6M19 4v13m-3-10 3-3 3 3'
  ],
  [
    'Slope angle',
    'Get the angle in degrees for a ramp or incline.',
    'M2 19h20M2 19 18 3M13 19a11 11 0 0 0-3-8'
  ],
  [
    'Rectangle area',
    'Measure a floor, wall or plot in square units.',
    'M3 4h18v16H3zM9 4v16m6-16v16M3 12h18'
  ],
  [
    'Slab volume',
    'Estimate concrete in cubic metres from area and slab thickness.',
    'M2 10 14 4l8 5-12 6zM2 10v5l8 5 12-6V9M10 15v5'
  ],
  [
    'Waste allowance',
    'Add a cutting or breakage allowance to the net quantity.',
    'M4 20 20 4M9 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0M21 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0'
  ],
  [
    'Truck loads',
    'Round up the trips required to haul loose material.',
    'M2 16V5h12v11H8M14 9h5l3 4v3h-2M8 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0M20 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0'
  ],
  [
    'Crew duration',
    'Plan whole shifts using the crew’s output per shift.',
    'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2'
  ],
  [
    'Unit cost',
    'Break a total price down to the cost of one unit.',
    'M3 3h9l10 10-9 9L3 12zM9 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0'
  ],
  [
    'Drawing scale',
    'Convert a measurement on a plan to metres on site.',
    'M2 16 16 2l6 6L8 22zM6 12l3 3m0-6 2 2m1-5 3 3'
  ],
  [
    'Required production',
    'Set a daily target for the work left before a deadline.',
    'M3 20V4m0 16h18M7 15l5-6 3 3 6-8m-5 0h5v5'
  ],
  [
    'Output per hour',
    'Check productivity against recorded crew hours.',
    'M2 19h20M5 15v-4m7 4V4m7 11V7'
  ],
  [
    'Retention',
    'Calculate the amount withheld from an eligible payment before caps.',
    'M4 10h16v11H4zM8 10V7a4 4 0 0 1 8 0v3m-4 5v2'
  ],
  [
    'Release by',
    'Work back from delivery to the latest order date using calendar days.',
    'M3 5h18v16H3zM7 3v4m10-4v4M3 10h18m-5 5H8m3-3-3 3 3 3'
  ]
];

function fieldGroup(title, ids) {
  return (
    '<section class="field-group"><h2>' +
    title +
    '</h2><div class="field-grid">' +
    ids
      .map(i => {
        const [name, description, path] = fieldCards[i];
        return (
          '<button type="button" class="field-card" aria-haspopup="dialog" data-tool="' +
          i +
          '"><svg width="26" height="26" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"><path d="' +
          path +
          '"/></svg><strong>' +
          esc(name) +
          '</strong><span>' +
          esc(description) +
          '</span><b>Calculate ' +
          ICON.arrow +
          '</b></button>'
        );
      })
      .join('') +
    '</div></section>'
  );
}

function hubBody(meta) {
  return (
    '<main id="ppc-main" class="ppc-main field-hub"><h1>Construction tools</h1><p>Quick calculations for the site and the office. No sign-in required.</p>' +
    fieldGroup('Site measurements', [0, 1, 2, 3, 4, 10]) +
    fieldGroup('Materials and logistics', [5, 7, 14]) +
    fieldGroup('Crew planning', [8, 11, 12]) +
    fieldGroup('Costs and allowances', [9, 6, 13]) +
    '<section class="field-group"><h2>Registration and procurement</h2><a class="field-card" href="/tools/ppc"><strong>PPC and GOJEP applicant walkthrough</strong><span>Get a checklist and printable application plan for Jamaican contractors, suppliers and consultants. Updated ' +
    esc(meta.verifiedOn) +
    '.</span><b>Open the walkthrough' +
    ICON.arrow +
    '</b></a></section>' +
    '<dialog id="field-tools" aria-labelledby="field-title"><form method="dialog"><button formnovalidate>Close</button><h2 id="field-title">Free tools</h2><p>Use matching units unless specified. Estimates only.</p><select hidden aria-label="Calculation"></select><label><span></span><input step="any"></label><label><span></span><input step="any"></label><output aria-live="polite"></output></form></dialog></main>'
  );
}

function intakeBody(meta) {
  const gradeOptions = GRADE_ORDER.map(function (id) {
    const g = GRADES[id];
    return (
      '<option value="' +
      id +
      '">' +
      esc(g.label + ': ' + feeShort(id) + ' per category') +
      '</option>'
    );
  }).join('');

  const gradeCards = GRADE_ORDER.map(function (id) {
    const g = GRADES[id];
    return (
      '<article class="ppc-grade-card">' +
      '<h4>' +
      esc(g.label) +
      '</h4>' +
      '<dl>' +
      '<div><dt>Contract ceiling</dt><dd>' +
      esc(g.ceiling) +
      '</dd></div>' +
      '<div><dt>Staff evidence</dt><dd>' +
      esc(g.staff) +
      '</dd></div>' +
      '<div><dt>Financial evidence</dt><dd>' +
      esc(g.financial) +
      '</dd></div>' +
      '<div><dt>Project history</dt><dd>' +
      esc(g.projects) +
      '</dd></div>' +
      '</dl>' +
      '<p class="ppc-grade-fee">Fee: ' +
      esc(feeLabel(id)) +
      '</p>' +
      '</article>'
    );
  }).join('');

  const holdingRows = HOLDINGS.map(function (h) {
    return (
      '<label class="ppc-check-row">' +
      '<input type="checkbox" name="holding" value="' +
      esc(h.key) +
      '">' +
      '<span><strong>' +
      esc(h.label) +
      '</strong><small>' +
      esc(h.hint) +
      '</small></span>' +
      '</label>'
    );
  }).join('');

  return (
    '<main id="ppc-main" class="ppc-main">' +
    '<section class="ppc-hero">' +
    '<p class="ppc-eyebrow">' +
    ICON.clock +
    '<span>PPC and GOJEP applicant walkthrough</span></p>' +
    '<h1>Get from where you are to a submitted application</h1>' +
    '<p class="ppc-lede">Answer six short questions. The tool builds the phase list for your path, pre-marks what you already hold, and opens the first thing you still need. No account needed.</p>' +
    '<div class="ppc-stamp">' +
    ICON.clock +
    '<div><strong>Statutory figures verified as of ' +
    esc(meta.verifiedOn) +
    '.</strong><span>Fees, thresholds and validity windows move. Confirm the current amounts on gojep.gov.jm before you submit or pay.</span></div>' +
    '</div>' +
    '</section>' +
    '<section class="ppc-intake" id="ppc-intake" aria-labelledby="ppc-intake-title">' +
    '<div class="ppc-panel">' +
    '<div class="ppc-panel-head">' +
    '<h2 id="ppc-intake-title">Build my plan</h2>' +
    '<p id="ppc-step-label">Step 1 of 3</p>' +
    '</div>' +
    '<form id="ppc-intake-form" novalidate>' +
    '<fieldset data-step="1" class="ppc-step">' +
    '<legend class="ppc-sr">Step 1: you and what you need</legend>' +
    '<div class="ppc-field">' +
    '<label for="ppc-name">Your name or business name</label>' +
    '<input id="ppc-name" name="name" type="text" maxlength="120" autocomplete="organization" required>' +
    '<p class="ppc-hint">This is how I will find your progress if you ask for help. Your business name is fine.</p>' +
    '</div>' +
    '<fieldset class="ppc-field">' +
    '<legend>What do you need?</legend>' +
    '<div class="ppc-options">' +
    '<label class="ppc-option"><input type="radio" name="need" value="A" required><span><strong>I only need a GOJEP supplier account</strong><small>For tenders below the PPC threshold.</small></span></label>' +
    '<label class="ppc-option"><input type="radio" name="need" value="B"><span><strong>I need a Tax Compliance Certificate (TCC or TCL)</strong><small>Clear the most common rejection cause first.</small></span></label>' +
    '<label class="ppc-option"><input type="radio" name="need" value="C"><span><strong>Register with PPC as a Goods and Services supplier</strong><small>No PPC registration fee on this route.</small></span></label>' +
    '<label class="ppc-option"><input type="radio" name="need" value="D"><span><strong>Register with PPC as a Works contractor</strong><small>Grades 1 to 5, with a grade dependent evidence bar.</small></span></label>' +
    '<label class="ppc-option"><input type="radio" name="need" value="E"><span><strong>Register as a Consultant or professional services provider</strong><small>Registers through the Goods and Services route.</small></span></label>' +
    '</div>' +
    '</fieldset>' +
    '<div class="ppc-actions"><button type="button" class="ppc-btn ppc-btn-primary" data-step-next>Continue' +
    ICON.arrow +
    '</button></div>' +
    '</fieldset>' +
    '<fieldset data-step="2" class="ppc-step" hidden>' +
    '<legend class="ppc-sr">Step 2: grade and experience</legend>' +
    '<div class="ppc-field" data-works-only hidden>' +
    '<label for="ppc-grade">Target PPC Works grade</label>' +
    '<select id="ppc-grade" name="grade">' +
    '<option value="">Not sure, help me choose</option>' +
    gradeOptions +
    '</select>' +
    '<p class="ppc-hint">Grades are assessed against the evidence you submit. Pick the one that matches your largest completed contract.</p>' +
    '</div>' +
    '<div class="ppc-chooser" id="ppc-chooser" hidden>' +
    '<h3>Compare the grades</h3>' +
    '<div class="ppc-grade-grid">' +
    gradeCards +
    '</div>' +
    '<div class="ppc-questions">' +
    '<div class="ppc-field">' +
    '<label for="ppc-largest">Largest single contract completed in the last 10 years</label>' +
    '<select id="ppc-largest">' +
    '<option value="">Choose a band</option>' +
    '<option value="100">Over J$100 million</option>' +
    '<option value="20">J$20 million to J$100 million</option>' +
    '<option value="5">J$5 million to J$20 million</option>' +
    '<option value="0">Under J$5 million</option>' +
    '</select>' +
    '</div>' +
    '<div class="ppc-field">' +
    '<label for="ppc-staff">Do you have in house Professional, Technical and Supervisory staff?</label>' +
    '<select id="ppc-staff">' +
    '<option value="">Choose one</option>' +
    '<option value="full">Yes, all three</option>' +
    '<option value="partial">Some of them</option>' +
    '<option value="none">No, none yet</option>' +
    '</select>' +
    '</div>' +
    '<p class="ppc-recommend" id="ppc-recommend" role="status"></p>' +
    '<button type="button" class="ppc-btn ppc-btn-quiet" id="ppc-use-recommend" hidden>Use this grade</button>' +
    '</div>' +
    '</div>' +
    '<fieldset class="ppc-field" data-startup-only hidden>' +
    '<legend>Are you a startup or new applicant?</legend>' +
    '<div class="ppc-options ppc-options-row">' +
    '<label class="ppc-option"><input type="radio" name="startup" value="yes" checked><span><strong>Yes, startup or new applicant</strong><small>A Works application is capped at four categories.</small></span></label>' +
    '<label class="ppc-option"><input type="radio" name="startup" value="no"><span><strong>No, established applicant</strong><small>Multiple categories are allowed where each is evidenced.</small></span></label>' +
    '</div>' +
    '</fieldset>' +
    '<div class="ppc-actions">' +
    '<button type="button" class="ppc-btn ppc-btn-quiet" data-step-back>Back</button>' +
    '<button type="button" class="ppc-btn ppc-btn-primary" data-step-next>Continue' +
    ICON.arrow +
    '</button>' +
    '</div>' +
    '</fieldset>' +
    '<fieldset data-step="3" class="ppc-step" hidden>' +
    '<legend class="ppc-sr">Step 3: what you already hold</legend>' +
    '<div class="ppc-field">' +
    '<p class="ppc-field-label">What do you already have?</p>' +
    '<p class="ppc-hint">Tick anything that is current. The tool will pre-mark the matching checklist items and open the first thing you still need.</p>' +
    '<div class="ppc-checks">' +
    holdingRows +
    '</div>' +
    '</div>' +
    '<div class="ppc-field" id="ppc-expiry-wrap" hidden>' +
    '<label for="ppc-expiry">When does your TCC or TCL expire?</label>' +
    '<input id="ppc-expiry" type="date">' +
    '<p class="ppc-hint">Optional. The plan will show the date and remind you to renew early.</p>' +
    '</div>' +
    '<p class="ppc-privacy">Your name, path and checklist are stored on this device. They are also saved to My MaNaGeR so the operator can open your file if you ask for help. Nothing else is collected.</p>' +
    '<p class="ppc-error" id="ppc-intake-error" role="alert"></p>' +
    '<div class="ppc-actions">' +
    '<button type="button" class="ppc-btn ppc-btn-quiet" data-step-back>Back</button>' +
    '<button type="submit" class="ppc-btn ppc-btn-primary" id="ppc-build">Build my plan' +
    ICON.arrow +
    '</button>' +
    '</div>' +
    '</fieldset>' +
    '</form>' +
    '</div>' +
    '</section>' +
    '<section id="ppc-plan" hidden aria-label="Your plan">' +
    '<div class="ppc-strip" id="ppc-strip"></div>' +
    '<div class="ppc-progress-panel">' +
    '<div class="ppc-progress-head">' +
    '<p id="ppc-progress-text">0 of 0 phases complete</p>' +
    '<div class="ppc-progress-actions">' +
    '<button type="button" class="ppc-btn ppc-btn-quiet ppc-btn-small" id="ppc-print">' +
    ICON.print +
    '<span>Print or save PDF</span></button>' +
    '<button type="button" class="ppc-btn ppc-btn-quiet ppc-btn-small" id="ppc-summary">' +
    ICON.copy +
    '<span>Save my progress</span></button>' +
    '<button type="button" class="ppc-btn ppc-btn-quiet ppc-btn-small" id="ppc-edit">Edit my answers</button>' +
    '<button type="button" class="ppc-btn ppc-btn-quiet ppc-btn-small" id="ppc-reset">Reset progress</button>' +
    '</div>' +
    '</div>' +
    '<div class="ppc-track" id="ppc-progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-label="Plan progress"><span id="ppc-progress-fill"></span></div>' +
    '<p class="ppc-sync" id="ppc-sync" role="status" aria-live="polite"></p>' +
    '</div>' +
    '<div id="ppc-notice"></div>' +
    '<div id="ppc-phases"></div>' +
    '<section id="ppc-complete" class="ppc-complete" hidden aria-labelledby="ppc-complete-title">' +
    '<h2 id="ppc-complete-title">Your plan is complete</h2>' +
    '<p id="ppc-complete-copy"></p>' +
    '</section>' +
    '<section class="ppc-contact" aria-labelledby="ppc-contact-title">' +
    '<div><h2 id="ppc-contact-title">Need hands on help?</h2>' +
    '<p>Guidance only is J$10,000 flat. Full document organisation is J$20,000, with follow up sessions at J$2,000 each. The PPC also answers general questions for free if you prefer to go direct.</p></div>' +
    '<a class="ppc-btn ppc-btn-primary" href="/contact">Ask about document help' +
    ICON.arrow +
    '</a>' +
    '</section>' +
    '</section>' +
    '<dialog id="ppc-help-dialog" class="ppc-dialog" aria-labelledby="ppc-help-title">' +
    '<form id="ppc-help-form" novalidate>' +
    '<h2 id="ppc-help-title">Ask for help with this step</h2>' +
    '<p class="ppc-hint" id="ppc-help-phase"></p>' +
    '<div class="ppc-field">' +
    '<label for="ppc-help-message">What are you stuck on?</label>' +
    '<textarea id="ppc-help-message" maxlength="500" rows="4" required></textarea>' +
    '</div>' +
    '<div class="ppc-field">' +
    '<label for="ppc-help-contact">Phone or email to reply to</label>' +
    '<input id="ppc-help-contact" type="text" maxlength="160" autocomplete="email" required>' +
    '</div>' +
    '<div class="ppc-trap" aria-hidden="true"><label for="ppc-help-company">Company website</label><input id="ppc-help-company" type="text" tabindex="-1" autocomplete="off"></div>' +
    '<p class="ppc-error" id="ppc-help-error" role="alert"></p>' +
    '<div class="ppc-actions">' +
    '<button type="button" class="ppc-btn ppc-btn-quiet" id="ppc-help-cancel">Cancel</button>' +
    '<button type="submit" class="ppc-btn ppc-btn-primary" id="ppc-help-send">Send request</button>' +
    '</div>' +
    '</form>' +
    '</dialog>' +
    '<div class="ppc-sr" id="ppc-live" aria-live="polite"></div>'
  );
}

function summaryBody() {
  return (
    '<main id="ppc-main" class="ppc-main ppc-summary-main">' +
    '<div class="ppc-summary-actions">' +
    '<a class="ppc-btn ppc-btn-quiet" href="/tools/ppc/apply">Back to the checklist</a>' +
    '<button type="button" class="ppc-btn ppc-btn-primary" id="ppc-print">' +
    ICON.print +
    '<span>Print or save PDF</span></button>' +
    '</div>' +
    '<div id="ppc-summary-root">' +
    '<section class="ppc-hero"><h1>Plan summary</h1><p class="ppc-lede">Open this page from the checklist on this device. If the plan is missing, go back and build it first.</p></section>' +
    '</div>' +
    '</main>'
  );
}

function documentFor(kind, meta) {
  const isSummary = kind === 'summary';
  const title = isSummary
    ? 'PPC plan summary | My MaNaGeR'
    : kind === 'hub'
      ? 'Tools | My MaNaGeR'
      : 'PPC and GOJEP applicant walkthrough | My MaNaGeR';
  const description = isSummary
    ? 'A printable summary of your PPC and GOJEP plan, with the short code, every phase and the verification date.'
    : kind === 'hub'
      ? 'Free My MaNaGeR workspace tools, including the PPC and GOJEP applicant walkthrough for Jamaican contractors, suppliers and consultants.'
      : 'Build a personal PPC and GOJEP plan for Jamaica: GOJEP account, TCC, Goods and Services, Works Grades 1 to 5, or Consultant. Checklist, progress and printable summary.';
  const canonical = isSummary ? '/tools/ppc/summary' : kind === 'hub' ? '/tools' : '/tools/ppc';
  const body = kind === 'hub' ? hubBody(meta) : isSummary ? summaryBody() : intakeBody(meta);
  const view = isSummary ? 'summary' : kind === 'hub' ? 'hub' : 'tool';
  return (
    head(title, description, canonical) +
    '<body class="ppc-body" data-ppc-view="' +
    view +
    '">' +
    topbar(view) +
    body +
    footer(meta) +
    (view === 'hub' ? '' : dataBlock()) +
    (view === 'hub'
      ? '<script src="/js/field-tools.js?v=793" defer></script>'
      : '<script src="/js/ppc-tool.js?v=3" defer></script>') +
    '</body></html>'
  );
}

export function ppcPageKind(normalized) {
  if (normalized === '/tools') {
    return 'hub';
  }
  if (normalized === '/tools/ppc' || normalized === '/tools/ppc/apply') {
    return 'tool';
  }
  if (normalized === '/tools/ppc/summary') {
    return 'summary';
  }
  return null;
}

export function renderPpcPage(kind, meta) {
  const safeMeta = {
    version: (meta && meta.version) || '2026-12-01',
    verifiedOn: (meta && meta.verifiedOn) || '2026-12-01'
  };
  return documentFor(kind, safeMeta);
}

export const PPC_FALLBACK_META = { version: '2026-12-01', verifiedOn: '2026-12-01' };
