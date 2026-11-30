#!/usr/bin/env node
/* ============================================================
   tools/gen-ci-shard-map.cjs
   GENERATOR (not a gate): build tools/ci-shard-map.json from measured
   Actions step durations, using LPT bin-packing plus the workflow's
   hard ordering constraints.

   Usage:
     node tools/gen-ci-shard-map.cjs --from tmp/ci-steps.json
     node tools/gen-ci-shard-map.cjs --run 46331776899
     node tools/gen-ci-shard-map.cjs --from tmp/ci-steps.json --phase 1 --phase-jobs browser-app,browser-calc
     node tools/gen-ci-shard-map.cjs --from tmp/ci-steps.json --dry-run

   --from reads cached step timings (array of {job, steps:[{name,seconds}]}
   or the raw Actions /jobs payload). --run fetches the Actions API.
   --phase 0 (default) emits shards:[1] and shard:1 for every step, so the
   static gate can prove the assignment model with no behaviour change.
   --phase 1 promotes planShard into shard and sets shards:[1..N] for the
   jobs named by --phase-jobs (all four when omitted); Phase 1 shards only
   the browser jobs, Phase 2 adds the cloud jobs.

   Shared constants are exported so tools/verify-ci-shards.cjs uses the
   same model instead of a second copy that can drift.
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const CI_FILE = path.join(ROOT, '.github', 'workflows', 'ci.yml');
const DEFAULT_OUT = path.join(ROOT, 'tools', 'ci-shard-map.json');

const HEAVY_JOBS = ['cloud-core', 'cloud-auth', 'browser-calc', 'browser-app'];

/* Run in every shard. Never carry a matrix.shard guard. */
const UNIVERSAL_STEPS = [
  'Install dependencies',
  'Build JS/CSS bundles',
  'T2: Start wrangler dev (background)',
  'T4: Install test deps (playwright devDep)',
  'T4: Start static QA server (serve.cjs)'
];
/* Keep if: always(); they clean up each shard independently. */
const ALWAYS_STEPS = ['Stop wrangler dev', 'T4: Stop static QA server'];
/* Ordered pair: the restart wipes :8787 state the next step reads. */
const COUPLED_PAIRS = [['T2: Wrangler restart for controls admin', 'T2: Controls admin']];
/* Atomic step that must own a shard outright (plan Phase 2). */
const FLOOR_STEPS = ['T2: Team RBAC (named members, tier caps)'];

function loadYaml() {
  try {
    return require('yaml');
  } catch (e) {
    const alt = path.join(ROOT, 'node_modules', 'yaml');
    if (fs.existsSync(alt)) {
      return require(alt);
    }
    throw new Error('the yaml devDependency is missing: npm install --save-dev yaml');
  }
}
function isUniversal(name) {
  return UNIVERSAL_STEPS.indexOf(name) > -1 || name.indexOf('Job summary (') === 0;
}
function isAlways(name) {
  return ALWAYS_STEPS.indexOf(name) > -1 || name.indexOf('Job summary (') === 0;
}
function isTestStep(name) {
  return !isUniversal(name) && !isAlways(name);
}
function parsedWorkflow() {
  return loadYaml().parse(fs.readFileSync(CI_FILE, 'utf8'));
}
function testStepNames(doc, job) {
  const steps = (doc.jobs[job] && doc.jobs[job].steps) || [];
  return steps
    .filter(s => s && typeof s.run === 'string')
    .map(s => String(s.name || '').trim())
    .filter(isTestStep);
}

function parseArgs(argv) {
  const out = {
    from: '',
    run: '',
    out: DEFAULT_OUT,
    phase: 0,
    shards: 3,
    phaseJobs: null,
    dryRun: false
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--from') {
      out.from = argv[++i];
    } else if (a === '--run') {
      out.run = argv[++i];
    } else if (a === '--out') {
      out.out = argv[++i];
    } else if (a === '--phase') {
      out.phase = Number(argv[++i]);
    } else if (a === '--shards') {
      out.shards = Number(argv[++i]);
    } else if (a === '--phase-jobs') {
      out.phaseJobs = argv[++i]
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
    } else if (a === '--dry-run') {
      out.dryRun = true;
    } else if (a === '--help' || a === '-h') {
      out.help = true;
    } else {
      throw new Error('unknown argument: ' + a);
    }
  }
  if (!out.from && !out.run) {
    throw new Error('pass --from <file> or --run <id>');
  }
  if (![0, 1, 2].includes(out.phase)) {
    throw new Error('--phase must be 0, 1 or 2');
  }
  if (!Number.isInteger(out.shards) || out.shards < 1 || out.shards > 6) {
    throw new Error('--shards must be an integer between 1 and 6');
  }
  if (out.phaseJobs) {
    const unknown = out.phaseJobs.filter(n => HEAVY_JOBS.indexOf(n) === -1);
    if (unknown.length) {
      throw new Error('--phase-jobs names unknown jobs: ' + unknown.join(','));
    }
  }
  return out;
}

function repoSlug() {
  if (process.env.GITHUB_REPOSITORY) {
    return process.env.GITHUB_REPOSITORY;
  }
  try {
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], {
      cwd: ROOT,
      encoding: 'utf8'
    }).trim();
    const m = url.match(/github\.com[:/]([^\/]+\/[^\/]+?)(?:\.git)?$/);
    if (m) {
      return m[1];
    }
  } catch (e) {
    /* fall through */
  }
  throw new Error('cannot determine GITHUB_REPOSITORY');
}

function apiJson(url, redirectsLeft) {
  const left = redirectsLeft === undefined ? 3 : redirectsLeft;
  return new Promise((resolve, reject) => {
    const headers = {
      'User-Agent': 'mmgr-ci-shard-map',
      Accept: 'application/vnd.github+json'
    };
    if (process.env.GITHUB_TOKEN) {
      headers.Authorization = 'Bearer ' + process.env.GITHUB_TOKEN;
    }
    https
      .get(url, { headers }, res => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          if (left === 0) {
            return reject(new Error('too many redirects'));
          }
          return apiJson(res.headers.location, left - 1).then(resolve, reject);
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', chunk => (body += chunk));
        res.on('end', () => {
          if (res.statusCode !== 200) {
            return reject(new Error('HTTP ' + res.statusCode + ': ' + body.slice(0, 300)));
          }
          try {
            resolve(JSON.parse(body));
          } catch (e) {
            reject(e);
          }
        });
      })
      .on('error', reject);
  });
}

async function fetchRun(runId) {
  const api = (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/$/, '');
  const slug = repoSlug();
  let page = 1;
  let jobs = [];
  let total = 0;
  for (;;) {
    const data = await apiJson(
      api + '/repos/' + slug + '/actions/runs/' + runId + '/jobs?per_page=100&page=' + page
    );
    jobs = jobs.concat(data.jobs || []);
    total = data.total_count || jobs.length;
    if (!(data.jobs || []).length || jobs.length >= total) {
      break;
    }
    page++;
    if (page > 20) {
      throw new Error('job pagination exceeded 20 pages');
    }
  }
  return jobs.map(j => ({
    job: String(j.name || '').replace(/ \([^)]*\)$/, ''),
    steps: (j.steps || [])
      .filter(s => s && s.name && s.started_at && s.completed_at && s.conclusion !== 'skipped')
      .map(s => ({
        name: String(s.name),
        seconds: Math.max(
          0,
          Math.round((Date.parse(s.completed_at) - Date.parse(s.started_at)) / 1000)
        )
      }))
  }));
}

function loadCached(file) {
  const raw = JSON.parse(fs.readFileSync(path.resolve(ROOT, file), 'utf8'));
  if (!raw || typeof raw !== 'object') {
    throw new Error('bad --from payload');
  }
  if (Array.isArray(raw.jobs) && raw.jobs[0] && raw.jobs[0].name) {
    return raw.jobs.map(j => ({
      job: String(j.name || '').replace(/ \([^)]*\)$/, ''),
      steps: (j.steps || [])
        .filter(s => s && s.name && s.started_at && s.completed_at)
        .map(s => ({
          name: String(s.name),
          seconds: Math.max(
            0,
            Math.round((Date.parse(s.completed_at) - Date.parse(s.started_at)) / 1000)
          )
        }))
    }));
  }
  if (Array.isArray(raw)) {
    return raw;
  }
  throw new Error('bad --from payload: expected an array or an Actions {jobs:[]} object');
}

/* Longest-processing-time-first, with floor steps reserved a shard of
   their own and the remaining work packed into the other shards. */
function binPack(items, shards) {
  const groups = [];
  for (let i = 0; i < shards; i++) {
    groups.push({ seconds: 0, floor: false });
  }
  const floors = items.filter(i => i.floor).sort((a, b) => b.seconds - a.seconds);
  if (floors.length > shards) {
    throw new Error('more floor steps than shards');
  }
  floors.forEach((item, index) => {
    groups[index].seconds += item.seconds;
    groups[index].floor = true;
    item.shard = index + 1;
  });
  const rest = items.filter(i => !i.floor).sort((a, b) => b.seconds - a.seconds);
  for (const item of rest) {
    let best = -1;
    for (let i = 0; i < shards; i++) {
      if (groups[i].floor) {
        continue;
      }
      if (best === -1 || groups[i].seconds < groups[best].seconds) {
        best = i;
      }
    }
    if (best === -1) {
      throw new Error('no non-floor shard available');
    }
    groups[best].seconds += item.seconds;
    item.shard = best + 1;
  }
  return groups;
}

function buildManifest(cached, doc, opts) {
  const secondsByJob = {};
  for (const entry of cached) {
    secondsByJob[entry.job] = {};
    for (const st of entry.steps || []) {
      secondsByJob[entry.job][st.name] = st.seconds || 0;
    }
  }
  const jobs = {};
  for (const job of HEAVY_JOBS) {
    const names = testStepNames(doc, job);
    const secs = secondsByJob[job] || {};
    const unseen = new Set(names);
    const items = [];
    for (const pair of COUPLED_PAIRS) {
      if (pair.every(n => unseen.has(n))) {
        pair.forEach(n => unseen.delete(n));
        items.push({
          names: pair,
          seconds: pair.reduce((sum, n) => sum + (secs[n] || 0), 0),
          floor: false,
          coupled: pair
        });
      }
    }
    for (const name of names) {
      if (!unseen.has(name)) {
        continue;
      }
      unseen.delete(name);
      items.push({
        names: [name],
        seconds: secs[name] || 0,
        floor: FLOOR_STEPS.indexOf(name) > -1
      });
    }
    const groups = binPack(items, opts.shards);
    const shardOf = {};
    const meta = {};
    for (const item of items) {
      for (const name of item.names) {
        shardOf[name] = item.shard;
        if (item.coupled) {
          meta[name] = { coupledWith: item.coupled.filter(n => n !== name)[0] };
        }
        if (item.floor) {
          meta[name] = Object.assign({}, meta[name], { floor: true });
        }
      }
    }
    /* Phase 1 promotes only the browser jobs; cloud jobs keep one shard
       until Phase 2. --phase-jobs narrows the promotion per wave. */
    const promoted = opts.phase > 0 && (!opts.phaseJobs || opts.phaseJobs.indexOf(job) > -1);
    jobs[job] = {
      shards: promoted ? Array.from({ length: opts.shards }, (_, i) => i + 1) : [1],
      planShards: Array.from({ length: opts.shards }, (_, i) => i + 1),
      planSeconds: groups.map(g => g.seconds),
      /* Recorded at generation time so the runtime gate needs no checkout
         of node_modules - the summary job has no npm install step. */
      shared: ((doc.jobs[job] && doc.jobs[job].steps) || [])
        .filter(s => s && typeof s.run === 'string')
        .map(s => String(s.name || '').trim())
        .filter(n => isUniversal(n) || isAlways(n)),
      steps: names.map(name =>
        Object.assign(
          {
            name,
            seconds: secs[name] || 0,
            shard: promoted ? shardOf[name] : 1,
            planShard: shardOf[name]
          },
          meta[name] || {}
        )
      )
    };
  }
  return {
    schema: 1,
    generated: new Date().toISOString(),
    measuredFrom: opts.run ? 'run ' + opts.run : 'cached ' + opts.from,
    phase: opts.phase,
    promotedJobs: HEAVY_JOBS.filter(j => jobs[j].shards.length > 1),
    planShards: opts.shards,
    jobs
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    process.stdout.write(fs.readFileSync(__filename, 'utf8').split('*/')[0] + '\n');
    return;
  }
  const doc = parsedWorkflow();
  const cached = opts.run ? await fetchRun(opts.run) : loadCached(opts.from);
  const manifest = buildManifest(cached, doc, opts);
  const json = JSON.stringify(manifest, null, 2) + '\n';
  if (!opts.dryRun) {
    fs.writeFileSync(opts.out, json);
  }
  process.stdout.write(
    'source: ' +
      manifest.measuredFrom +
      '  phase: ' +
      opts.phase +
      '  plan shards: ' +
      opts.shards +
      '\n'
  );
  for (const job of HEAVY_JOBS) {
    const j = manifest.jobs[job];
    const mean = j.planSeconds.reduce((a, b) => a + b, 0) / j.planSeconds.length;
    process.stdout.write(
      '  ' +
        job.padEnd(13) +
        'tasks ' +
        String(j.steps.length).padStart(3) +
        '  plan seconds ' +
        j.planSeconds.map(s => String(s).padStart(4)).join(' / ') +
        '  mean ' +
        Math.round(mean) +
        (MANIFEST_FLOOR(job, manifest) ? '  (floor step reserves a shard)' : '') +
        '\n'
    );
  }
  if (opts.dryRun) {
    process.stdout.write('dry-run: manifest not written\n');
  } else {
    process.stdout.write('wrote ' + path.relative(ROOT, opts.out) + '\n');
  }
}

function MANIFEST_FLOOR(job, manifest) {
  return manifest.jobs[job].steps.some(s => s.floor === true);
}

if (require.main === module) {
  main().catch(e => {
    process.stderr.write('gen-ci-shard-map: ' + (e && e.message) + '\n');
    process.exit(1);
  });
}

module.exports = {
  ROOT,
  CI_FILE,
  HEAVY_JOBS,
  UNIVERSAL_STEPS,
  ALWAYS_STEPS,
  COUPLED_PAIRS,
  FLOOR_STEPS,
  loadYaml,
  isUniversal,
  isAlways,
  isTestStep,
  parsedWorkflow,
  testStepNames
};
