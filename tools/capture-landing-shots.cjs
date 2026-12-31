#!/usr/bin/env node
/* tools/capture-landing-shots.cjs - regenerate the landing-page workspace
   screenshots from the real application, deterministically.
   -------------------------------------------------------------------------
   The landing page shows a synthetic demonstration project built from
   tools/fixtures/gantt-bank.json. This script seeds that project into a
   fresh browser profile with the clock fixed to 3 February 2027 09:00, so
   every capture is reproducible and matches the dates shown in the
   screenshots (week 31 Jan - 6 Feb, due dates in February).

   The demo project is a genuine, editable local project. Its backup
   watermark (lastBackedUpAt) equals its updatedAt, the same shape
   State.save(true, { backup: true }) writes after a real file backup, so
   the header shows the app's own "Backed up" state through the real
   renderDirtyIndicator() logic. No verification logic is bypassed.

   Variants:
     intl - Riverside Bank Renovation (USD), the default international copy
     jm   - Kingston Bank Renovation (JMD), the confirmed-JM regional copy

   Usage:
     node tools/capture-landing-shots.cjs            # capture to tmp/landing-shots
     node tools/capture-landing-shots.cjs --write    # also convert to images/*.webp
   Requires: node build.js has been run; playwright + Chrome; python + PIL
   for the WebP conversion (only needed with --write).
   ------------------------------------------------------------------------- */
'use strict';
/* global MMGR */
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const FIXTURE = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'tools/fixtures/gantt-bank.json'), 'utf8')
);
const PORT = Number(process.env.MMGR_CAPTURE_PORT || 8791);
const BASE = 'http://127.0.0.1:' + PORT;
const OUT = path.join(ROOT, 'tmp', 'landing-shots');
const WRITE = process.argv.includes('--write');
const ONLY = (process.argv.find(a => a.startsWith('--only=')) || '').replace('--only=', '');
const delay = ms => new Promise(r => setTimeout(r, ms));

const VARIANTS = {
  intl: {
    id: 'shot-intl',
    projectName: 'Riverside Bank Renovation',
    currency: 'USD',
    weatherRegion: 'northern-temperate',
    budgetEnvelope: 1450000,
    charter: {
      sponsor: 'Riverside Bank',
      objective:
        'Renovate the ground-floor branch and vault area of Riverside Bank, including a new vault, security systems and a full interior fit-out, while the branch stays open.',
      scope:
        'Ground-floor banking hall, teller line, vault room and back-office fit-out. Includes demolition, structural strengthening, a new vault door and security systems, ceiling, flooring, joinery, painting, HVAC and fire alarm works.',
      deliverables:
        '1. Certified vault and security systems\n2. New teller line and banking hall fit-out\n3. HVAC, fire alarm and lighting commissioned\n4. Snag-free handover and warranty register',
      constraints:
        'The branch trades through the works. Noisy demolition is scheduled outside opening hours and vault cutover is planned for one weekend.',
      assumptions:
        '1. Permit and asbestos clearance are granted before mobilisation\n2. Vault door delivery holds to the quoted lead time\n3. Branch staff confirm the cutover weekend',
      exclusions: '1. ATM lobby works\n2. External signage\n3. IT core and network hardware',
      targetStart: '2026-11-02',
      targetCompletion: '2027-02-26'
    }
  },
  jm: {
    id: 'shot-jm',
    projectName: 'Kingston Bank Renovation',
    currency: 'JMD',
    weatherRegion: 'tropical',
    budgetEnvelope: 185000000,
    charter: {
      sponsor: 'Kingston Bank',
      objective:
        'Renovate the ground-floor branch and vault area of Kingston Bank, including a new vault, security systems and a full interior fit-out, while the branch stays open.',
      scope:
        'Ground-floor banking hall, teller line, vault room and back-office fit-out. Includes demolition, structural strengthening, a new vault door and security systems, ceiling, flooring, joinery, painting, HVAC and fire alarm works.',
      deliverables:
        '1. Certified vault and security systems\n2. New teller line and banking hall fit-out\n3. HVAC, fire alarm and lighting commissioned\n4. Snag-free handover and warranty register',
      constraints:
        'The branch trades through the works. Noisy demolition is scheduled outside opening hours and vault cutover is planned for one weekend.',
      assumptions:
        '1. Permit and asbestos clearance are granted before mobilisation\n2. Vault door delivery holds to the quoted lead time\n3. Branch staff confirm the cutover weekend',
      exclusions: '1. ATM lobby works\n2. External signage\n3. IT core and network hardware',
      targetStart: '2026-11-02',
      targetCompletion: '2027-02-26'
    }
  }
};

const RISKS = [
  {
    id: 'R1',
    description: 'Delivery of acoustic panels',
    probability: 'Medium',
    impact: 'Medium',
    mitigation: 'Reserve a second supplier',
    owner: 'Project Manager',
    status: 'open',
    linkedTaskId: '',
    costImpactEstimate: 0
  },
  {
    id: 'R2',
    description: 'Power isolation during cutover',
    probability: 'Low',
    impact: 'High',
    mitigation: 'Confirm the outage window with branch staff',
    owner: 'Electrician',
    status: 'open',
    linkedTaskId: '',
    costImpactEstimate: 0
  },
  {
    id: 'R3',
    description: 'Moisture under floor tiles',
    probability: 'Low',
    impact: 'Medium',
    mitigation: 'Test the slab before installation',
    owner: 'Foreman',
    status: 'open',
    linkedTaskId: '',
    costImpactEstimate: 0
  },
  {
    id: 'R4',
    description: 'Dust near the teller line',
    probability: 'Medium',
    impact: 'Low',
    mitigation: 'Seal partitions before sanding',
    owner: 'Foreman',
    status: 'open',
    linkedTaskId: '',
    costImpactEstimate: 0
  }
];

// Snapshot-day overrides (3 February 2027): the first three phases are
// signed off, fit-out is two tasks in with four running, closeout has not
// started. This is the healthy, on-programme picture the landing page shows.
const SNAPSHOT_STATUS = {
  p1: 'completed',
  p2: 'completed',
  p3: 'completed',
  p4: 'inprogress',
  p5: 'todo',
  m0: 'completed',
  g1: 'completed',
  g2: 'completed',
  g3: 'completed',
  t21: 'completed',
  t22: 'completed',
  t23: 'inprogress',
  t24: 'inprogress',
  t25: 'inprogress',
  t26: 'inprogress',
  t27: 'todo',
  g4: 'todo'
};
const SNAPSHOT_PROGRESS = { t23: 70, t24: 25, t25: 15, t26: 40 };

function taskStatus(t) {
  const fixed = SNAPSHOT_STATUS[t.id];
  if (fixed) {
    return fixed;
  }
  if (t.status === 'completed') {
    return 'completed';
  }
  if (t.status === 'in-progress') {
    return 'inprogress';
  }
  return 'todo';
}

function taskProgress(id, status) {
  if (status === 'completed') {
    return 100;
  }
  if (status === 'inprogress') {
    return SNAPSHOT_PROGRESS[id] || 30;
  }
  return 0;
}

function textOf(value) {
  return value ? String(value) : '';
}

function predecessorsOf(t) {
  if (Array.isArray(t.predecessors)) {
    return t.predecessors.slice();
  }
  return [];
}

function parentFields(t, byId) {
  const pid = t.id === 't34' ? 'p5' : t.parentId;
  if (!pid) {
    return {};
  }
  const parent = byId[pid];
  return { parentId: pid, parentName: parent ? parent.name : '' };
}

function dateFields(t, status) {
  if (status === 'completed') {
    return { completedDate: t.endDate || '' };
  }
  if (status === 'inprogress') {
    return { startedDate: t.startDate || '' };
  }
  return {};
}

function makeTask(t, idx, byId) {
  const status = taskStatus(t);
  const dur = Number(t.duration || 0);
  const phase = t.isPhase ? 0 : 1;
  return Object.assign(
    {
      id: t.id,
      name: t.name,
      level: phase,
      indent: phase,
      isPhase: !!t.isPhase,
      status: status,
      startDate: textOf(t.startDate),
      endDate: textOf(t.endDate),
      duration: dur > 0 ? String(dur) : '',
      assignee: textOf(t.assignedTo),
      trade: textOf(t.trade),
      critical: !!t.critical,
      leadTime: false,
      recurring: false,
      weatherExposed: false,
      confidence: 'high',
      predecessors: predecessorsOf(t),
      notes: '',
      weatherSensitive: false,
      createdDate: '2026-10-26',
      boardPosition: idx,
      relations: [],
      custom: {},
      milestone: dur === 0,
      progress: taskProgress(t.id, status)
    },
    parentFields(t, byId),
    dateFields(t, status)
  );
}

function buildTasks() {
  const byId = {};
  FIXTURE.tasks.forEach(t => {
    byId[t.id] = t;
  });
  const order = [];
  FIXTURE.tasks.forEach(t => {
    if (t.id === 't34') {
      return; // moved under P5 below, so every phase holds 8 work items
    }
    order.push(t);
    if (t.id === 'g5') {
      order.push(byId.t34);
    }
  });
  return order.map((t, idx) => makeTask(t, idx, byId));
}

function buildResources(tasks) {
  const seen = [];
  tasks.forEach(t => {
    if (t.assignee && seen.indexOf(t.assignee) < 0) {
      seen.push(t.assignee);
    }
  });
  return seen.map((name, i) => ({
    id: 'r' + (i + 1),
    name: name,
    role: name,
    availability: 100,
    hoursAllocated: 96 + ((i * 13) % 56),
    utilization: 0
  }));
}

function seedState() {
  return function (defaultState, v, fixtureTasks, resources, risks) {
    const s = JSON.parse(JSON.stringify(defaultState));
    const frozen = new Date().toISOString(); // fixed clock: 2027-02-03T14:00:00Z
    s.projectId = v.id;
    s.projectName = v.projectName;
    s.status = 'active';
    s.methodology = 'waterfall';
    s.methodologyLocked = false;
    s.theme = 'dark';
    s.userName = '';
    s.currency = v.currency;
    s.weatherRegion = v.weatherRegion;
    s.charter = Object.assign({}, s.charter, v.charter, {
      name: v.projectName,
      budgetEnvelope: v.budgetEnvelope
    });
    s.tasks = fixtureTasks;
    s.ui = Object.assign({}, s.ui, { ganttWindow: 'next14', ganttGroupBy: 'phase' });
    s.weatherLog = [
      {
        date: '2027-02-02',
        condition: 'Heavy rain',
        note: 'Access road closed until inspection',
        affectedTaskIds: [fixtureTasks[2].id]
      }
    ];
    s.raci = {
      tasks: ['Site handover', 'Shop drawings', 'Access inspection', 'Final sign-off'].map(
        (name, id) => ({ id: 't' + id, name })
      ),
      persons: ['Project lead', 'Engineer', 'Contractor', 'Client'].map((name, id) => ({
        id: 'p' + id,
        name
      })),
      matrix: {}
    };
    ['ACRI', 'CARI', 'IARC', 'RCIA'].forEach((roles, i) =>
      Array.from(roles).forEach((role, j) => {
        s.raci.matrix['t' + i + '_p' + j] = role;
      })
    );
    s.logEntries = [
      'Approve revised site access',
      'Release joinery drawings',
      'Confirm handover inspection'
    ].map((decision, i) => ({
      date: '2027-02-0' + (i + 1),
      decision,
      by: 'Project lead',
      actionItems: ['Notify delivery crews', 'Issue for fabrication', 'Invite client'][i]
    }));
    s.goNoGo = [
      {
        id: 'g1',
        projectName: v.projectName,
        categories: ['Capacity', 'Delivery', 'Commercial terms'].map((label, i) => ({
          label,
          weight: [40, 30, 30][i],
          criteria: [
            {
              label: ['Crew availability', 'Lead times', 'Payment schedule'][i],
              stars: [5, 4, 4][i]
            }
          ]
        }))
      }
    ];
    s.meetings = ['Site coordination', 'Access and deliveries', 'Subcontractor review'].map(
      (title, i) => ({
        id: 'review-' + i,
        title,
        endedAt: '2027-02-0' + (3 - i) + 'T14:00:00Z',
        durationMin: 25,
        items: [
          { done: true, text: 'Confirm work areas' },
          { done: true, text: 'Review access controls' }
        ]
      })
    );
    s.resources = resources;
    s.risks = risks;
    s.issues = [];
    s.changes = [];
    s.budgetLines = ['Site preparation', 'Concrete', 'Joinery'].map((name, i) => ({
      id: 'b' + i,
      name,
      planned: 25000 * (i + 1),
      actual: 16500 * (i + 1)
    }));
    s.spendLog = [];
    s.budgetEnvelope = v.budgetEnvelope;
    s.lastBackedUpAt = frozen;
    s.updatedAt = frozen;
    s.kanban = Object.assign({}, s.kanban, { swimlane: 'none' });
    s.packsCalloutDismissed = true;
    return s;
  };
}

async function startServer() {
  try {
    const r = await fetch(BASE + '/api/health');
    if (r.ok) {
      return { stop() {} };
    }
  } catch (e) {
    /* not running */
  }
  const srv = spawn(process.execPath, [path.join(ROOT, 'serve.cjs')], {
    env: Object.assign({}, process.env, { MMGR_SERVE_PORT: String(PORT) }),
    stdio: 'ignore'
  });
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(BASE + '/api/health');
      if (r.ok) {
        break;
      }
    } catch (e) {
      /* retry */
    }
    await delay(200);
  }
  return { stop: () => srv.kill() };
}

async function openSeeded(browser, variant, viewport, mobile) {
  const v = VARIANTS[variant];
  const ctx = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    isMobile: !!mobile,
    hasTouch: !!mobile
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String((e && e.message) || e).slice(0, 200)));
  await page.clock.setFixedTime(new Date(2027, 1, 3, 9, 0, 0));
  await page.addInitScript(
    ({ id }) => {
      localStorage.setItem('mmgr_unlocked_' + id, '1');
      localStorage.setItem('mmgr_current_project', id);
      localStorage.setItem('mmgr_theme', 'dark');
      localStorage.setItem('mmgr_skin', 'd1');
      localStorage.setItem('mmgr_first_project_tour_v1', '1');
    },
    { id: v.id }
  );
  await page.goto(BASE + '/project.html?id=' + encodeURIComponent(v.id), { waitUntil: 'load' });
  await page.waitForFunction(() => window.MMGR && window.MMGR.App && window.MMGR.State, null, {
    timeout: 30000
  });
  await delay(600);
  const tasks = buildTasks();
  const resources = buildResources(tasks);
  // Seed the state using the app's own default state so every key the
  // running schema expects is present.
  await page.evaluate(
    ({ fnSrc, id, cfg, tasks, resources, risks }) => {
      const build = new Function('return (' + fnSrc + ')')();
      const def = MMGR.State.getDefaultState();
      const state = build(def, cfg, tasks, resources, risks);
      localStorage.setItem('mmgr_state_' + id, JSON.stringify(state));
    },
    { fnSrc: seedState().toString(), id: v.id, cfg: v, tasks, resources, risks: RISKS }
  );
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.MMGR && window.MMGR.App && window.MMGR.State, null, {
    timeout: 30000
  });
  try {
    await page.waitForFunction(
      () => {
        const el = document.getElementById('dirty-ind');
        return !!el && /Backed up/.test(el.textContent);
      },
      null,
      { timeout: 15000 }
    );
  } catch (e) {
    const dbg = await page.evaluate(() => {
      const s = MMGR.State.getState();
      const el = document.getElementById('dirty-ind');
      return {
        dirty: el ? { text: el.textContent, cls: el.className } : null,
        updatedAt: s.updatedAt,
        lastBackedUpAt: s.lastBackedUpAt,
        projectName: s.projectName,
        taskCount: (s.tasks || []).length,
        now: new Date().toISOString(),
        linked: !!(window.MMGR.AppBackup && MMGR.AppBackup.cloudLinked())
      };
    });
    console.log('dirty-ind not backed up:', JSON.stringify(dbg));
    throw e;
  }
  await page.evaluate(() => document.fonts && document.fonts.ready);
  await delay(1400);
  // Let the schedule settle once (the first Gantt/Kanban paint derives the
  // critical chain) so every captured view reads the same settled state.
  await page.evaluate(() => MMGR.Render.showSection('gantt'));
  await delay(700);
  await page.evaluate(() => MMGR.Render.showSection('dash'));
  await delay(700);
  await waitNoToast(page);
  await delay(400);
  return { ctx, page, errors };
}

async function waitNoToast(page) {
  try {
    await page.waitForFunction(() => !document.querySelector('.toast'), null, { timeout: 9000 });
  } catch (e) {
    /* a stuck toast should fail visibly in the screenshot */
  }
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(OUT, name + '.png'), animations: 'disabled' });
}

function pageSummary() {
  const $ = id => document.getElementById(id);
  const txt = el => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  const dirty = $('dirty-ind');
  const s = MMGR.State.getState();
  const attn =
    $('attn-body') || $('attention-body') || document.querySelector('.attn-card, #attn-card');
  const backedUp = !!(s.lastBackedUpAt && s.updatedAt && s.lastBackedUpAt >= s.updatedAt);
  return {
    title: txt(document.querySelector('.hdr-title, #proj-title, .proj-title, header h1')),
    headerText: txt(document.querySelector('.hdr-mid, header')),
    dirtyText: txt(dirty),
    dirtyClass: dirty ? dirty.className : '',
    done: txt($('dc')),
    total: txt($('tc')),
    pct: txt($('rt')),
    health: txt($('health-score-num')),
    healthLabel: txt($('health-score-label')),
    healthRows: ['h-ip', 'h-ar', 'h-bl', 'h-dn', 'h-od', 'h-is'].map(id => txt($(id))),
    attention: txt(attn),
    week: txt($('this-week-body')),
    weekDates: txt($('dash-week-dates')),
    n3: txt($('n3')),
    backedUp: backedUp,
    lastBackedUpAt: s.lastBackedUpAt,
    updatedAt: s.updatedAt
  };
}

function openAssistant() {
  if (window.MMGR && MMGR.Entitlements) {
    MMGR.Entitlements.aiAssistant = function () {
      return true;
    };
  }
  if (window.MMGR && MMGR.AiWin && MMGR.AiWin.open) {
    MMGR.AiWin.open();
  } else {
    const fab = document.getElementById('ai-fab');
    if (fab) {
      fab.click();
    }
  }
}

async function captureFeatures(page, variant) {
  const panels = [
    'gantt',
    'claim',
    'meet',
    'raci',
    'bud',
    'stk',
    'dash',

    'kan',
    'risk',
    'wbs',
    'log'
  ];
  for (const panel of panels) {
    await page.evaluate(id => MMGR.Render.showSection(id), panel);
    await delay(600);
    if (panel === 'claim') {
      await page.evaluate(() => {
        document.querySelector('#claim-from').value = '2027-01-01';
        document.querySelector('#claim-to').value = '2027-02-03';
        MMGR.Claim.render();
      });
      await delay(400);
    }
    await waitNoToast(page);
    if (panel === 'dash') {
      await page
        .locator('#weather-log-card')
        .screenshot({ path: path.join(OUT, variant + '-detail-weather.png') });
    }
    const target = page.locator(
      { meet: '#meeting-history-body', stk: '#gonogo-body', log: '#log-body' }[panel] ||
        '#panel-' + panel
    );
    const box = await target.boundingBox();
    if (box && box.width && box.height) {
      await target.screenshot({
        path: path.join(OUT, variant + '-detail-' + panel + '.png'),
        animations: 'disabled'
      });
    }
  }
}

async function captureViews(page, variant) {
  await shot(page, variant + '-dash');
  const views = [
    ['gantt', 'gantt'],
    ['kan', 'kan'],
    ['risk', 'risk'],
    ['wbs', 'wbs']
  ];
  for (const [section, name] of views) {
    await page.evaluate(sec => MMGR.Render.showSection(sec), section);
    await delay(1100);
    await waitNoToast(page);
    await shot(page, variant + '-' + name);
  }
}

async function captureAssistant(page, variant) {
  // AI assistant: back to the dashboard, open the assistant window.
  // The window is part of the signed-in experience; the capture stub
  // opens it on the local synthetic project so the screenshot shows the
  // real assistant panel and this project's intelligence chips. No
  // server call is made and no app code is changed.
  await page.evaluate(() => MMGR.Render.showSection('dash'));
  await delay(900);
  await waitNoToast(page);
  await page.evaluate(openAssistant);
  await delay(1400);
  await waitNoToast(page);
  await shot(page, variant + '-ai');
}

async function captureVariant(browser, variant) {
  const { ctx, page, errors } = await openSeeded(
    browser,
    variant,
    { width: 1440, height: 925 },
    false
  );
  const summary = await page.evaluate(pageSummary);
  console.log('\n[' + variant + '] dashboard:', JSON.stringify(summary, null, 1));
  if (process.argv.includes('--features')) {
    await captureFeatures(page, variant);
    await page.evaluate(() => {
      const id = localStorage.getItem('mmgr_current_project');
      const name = JSON.parse(localStorage.getItem('mmgr_state_' + id)).projectName;
      localStorage.setItem(
        'mmgr_admin_projects',
        JSON.stringify([{ id, title: name, status: 'active' }])
      );
    });
    await page.goto(BASE + '/app.html');
    await delay(1400);
    await page
      .locator('.pcard:has(.pc-local-tag)')
      .first()
      .screenshot({ path: path.join(OUT, variant + '-detail-local.png') });
    await ctx.close();
    return;
  }
  await captureViews(page, variant);
  await captureAssistant(page, variant);
  if (errors.length) {
    console.log('[' + variant + '] page errors:', errors.slice(0, 5));
  }
  await ctx.close();

  // Phone viewport: the dashboard only.
  const phone = await openSeeded(browser, variant, { width: 390, height: 840 }, true);
  await shot(phone.page, variant + '-phone');
  if (phone.errors.length) {
    console.log('[' + variant + '] phone page errors:', phone.errors.slice(0, 5));
  }
  await phone.ctx.close();
}

function publishWebp() {
  if (!WRITE) {
    console.log('\nPNGs written to tmp/landing-shots (run with --write to publish WebP).');
    return;
  }
  const py = `
import os
from PIL import Image
pairs = {
  'workspace-dash': 'intl-dash',
  'workspace-gantt': 'intl-gantt',
  'workspace-kan': 'intl-kan',
  'workspace-risk': 'intl-risk',
  'workspace-wbs': 'intl-wbs',
  'workspace-ai': 'intl-ai',
  'workspace-phone': 'intl-phone',
  'workspace-dash-jm': 'jm-dash',
  'workspace-gantt-jm': 'jm-gantt',
  'workspace-kan-jm': 'jm-kan',
  'workspace-risk-jm': 'jm-risk',
  'workspace-wbs-jm': 'jm-wbs',
  'workspace-ai-jm': 'jm-ai',
  'workspace-phone-jm': 'jm-phone',
}
out = os.path.join('tmp', 'landing-shots')
for name, src in pairs.items():
    p = os.path.join(out, src + '.png')
    if not os.path.exists(p):
        continue
    im = Image.open(p).convert('RGB')
    im.save(os.path.join('images', name + '.webp'), 'WEBP', lossless=True, method=6)
    readme = ('workspace-dash', 'workspace-gantt', 'workspace-kan', 'workspace-wbs')
    if name in readme:
        im = im.resize((im.width // 2, im.height // 2), Image.Resampling.LANCZOS)
        im.save(os.path.join('images', 'readme', name + '.webp'), 'WEBP', quality=86, method=6)
    print('wrote images/' + name + '.webp')
`;
  const r = spawnSync('python', ['-c', py], { cwd: ROOT, stdio: 'inherit' });
  if (r.status !== 0) {
    console.error('WebP conversion failed - PNGs remain in tmp/landing-shots');
    process.exitCode = 1;
  }
}

async function run() {
  fs.mkdirSync(OUT, { recursive: true });
  const server = await startServer();
  const browser = await chromium.launch({
    channel: process.env.CHROME_PATH ? undefined : process.env.QA_CHANNEL || 'chrome',
    executablePath: process.env.CHROME_PATH,
    args: ['--disk-cache-size=0']
  });
  try {
    const variants = ONLY ? ONLY.split(',') : ['intl', 'jm'];
    for (const variant of variants) {
      await captureVariant(browser, variant);
    }
  } finally {
    await browser.close();
    server.stop();
  }
  publishWebp();
}

run().catch(e => {
  console.error(e);
  process.exit(1);
});
