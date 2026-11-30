#!/usr/bin/env node
/* ============================================================
   tools/verify-ci-shard-runtime.cjs
   GATE: runtime half of the CI sharding safeguard.

   Reads the Actions API for the current run and proves that every step
   in tools/ci-shard-map.json actually executed in exactly one shard,
   with a conclusion other than "skipped". The static gate reads YAML;
   this one reads what ran, so a guard pointing at a shard that does not
   exist can never pass silently.

   In CI it needs no arguments (GITHUB_RUN_ID / GITHUB_REPOSITORY /
   GITHUB_TOKEN, plus the job-level `permissions: actions: read`).
   Locally: --run <id> or --from <api-jobs.json>.

   Registry: docs/CI-TEST-COVERAGE.md -> CI row (summary job).
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');
const { execFileSync } = require('child_process');
const M = require('./gen-ci-shard-map.cjs');

const MANIFEST_FILE = path.join(M.ROOT, 'tools', 'ci-shard-map.json');
const results = [];
const log = s => process.stdout.write('[ci-shard-runtime] ' + s + '\n');
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok });
  log(
    (ok ? 'PASS' : 'FAIL') +
      '  ' +
      name +
      (ok ? '' : '  <-- ' + JSON.stringify(detail === undefined ? null : detail).slice(0, 3000))
  );
};

function parseArgs(argv) {
  const out = { from: '', run: '' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--run') {
      out.run = argv[++i];
    } else if (argv[i] === '--from') {
      out.from = argv[++i];
    } else {
      throw new Error('unknown argument: ' + argv[i]);
    }
  }
  out.run = out.run || process.env.GITHUB_RUN_ID || '';
  return out;
}

function repoSlug() {
  if (process.env.GITHUB_REPOSITORY) {
    return process.env.GITHUB_REPOSITORY;
  }
  try {
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], {
      cwd: M.ROOT,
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
      'User-Agent': 'mmgr-ci-shard-runtime',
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

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function apiJsonRetry(url) {
  let last;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await apiJson(url);
    } catch (e) {
      last = e;
      if (attempt < 3) {
        await delay(200 * attempt);
      }
    }
  }
  throw last;
}

async function fetchJobs(runId) {
  const api = (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/$/, '');
  const slug = repoSlug();
  let page = 1;
  let jobs = [];
  let total = 0;
  for (;;) {
    const data = await apiJsonRetry(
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
  return jobs;
}

function loadCached(file) {
  const raw = JSON.parse(fs.readFileSync(path.resolve(M.ROOT, file), 'utf8'));
  const jobs = Array.isArray(raw) ? raw : raw.jobs;
  if (!Array.isArray(jobs)) {
    throw new Error('bad --from payload: expected {jobs:[...]}');
  }
  return jobs;
}

function shardOf(name, key) {
  if (name === key) {
    return 1;
  }
  if (name.indexOf(key + ' (') !== 0) {
    return -1;
  }
  /* A single-shard matrix job is named "cloud-core (1)"; a multi-shard
     one is "cloud-core (2/3)". Both carry the shard number. */
  const m = String(name).match(/\((\d+)(?:\/\d+)?\)$/);
  return m ? Number(m[1]) : -1;
}

async function run() {
  const opts = parseArgs(process.argv.slice(2));
  check('a run id or --from file is available', !!(opts.run || opts.from), opts);
  if (!opts.run && !opts.from) {
    return;
  }
  check('the shard manifest exists', fs.existsSync(MANIFEST_FILE), MANIFEST_FILE);
  if (!fs.existsSync(MANIFEST_FILE)) {
    return;
  }
  if (opts.run && !opts.from && process.env.GITHUB_ACTIONS && !process.env.GITHUB_TOKEN) {
    log(
      'WARN  GITHUB_TOKEN is not set; the Actions API call is unauthenticated and may rate-limit'
    );
  }
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_FILE, 'utf8'));
  const jobs = opts.from ? loadCached(opts.from) : await fetchJobs(opts.run);
  check(
    'the Actions API returned jobs',
    Array.isArray(jobs) && jobs.length > 0,
    jobs && jobs.length
  );
  if (!Array.isArray(jobs)) {
    return;
  }

  for (const job of M.HEAVY_JOBS) {
    const mj = manifest.jobs[job];
    const expected = mj.shards.slice();
    const found = new Map();
    for (const j of jobs) {
      const n = shardOf(String(j.name || ''), job);
      if (n > 0) {
        if (found.has(n)) {
          check(job + ': shard ' + n + ' appears once', false, j.name);
        } else {
          found.set(n, j);
        }
      }
    }
    check(
      job + ': all ' + expected.length + ' shard job(s) reported',
      expected.every(n => found.has(n)) && found.size === expected.length,
      { expected, got: [...found.keys()] }
    );
    if (!expected.every(n => found.has(n))) {
      continue;
    }

    const stepRuns = name => {
      const seen = [];
      for (const n of expected) {
        const steps = ((found.get(n) && found.get(n).steps) || []).filter(
          s => s && s.name === name
        );
        if (steps.some(s => s.conclusion !== 'skipped')) {
          seen.push({ shard: n, conclusion: steps.map(s => s.conclusion).join(',') });
        }
      }
      return seen;
    };

    const notRun = [];
    const duplicated = [];
    const failed = [];
    for (const ms of mj.steps) {
      const seen = stepRuns(ms.name);
      if (seen.length === 0) {
        notRun.push(ms.name);
      } else if (seen.length !== 1) {
        duplicated.push({ name: ms.name, seen });
      } else if (
        ['failure', 'cancelled', 'timed_out', 'action_required'].indexOf(seen[0].conclusion) > -1
      ) {
        failed.push({ name: ms.name, shard: seen[0].shard, conclusion: seen[0].conclusion });
      }
    }
    check(job + ': every mapped step ran', notRun.length === 0, notRun);
    check(job + ': no mapped step ran in two shards', duplicated.length === 0, duplicated);
    check(job + ': no mapped step failed', failed.length === 0, failed);

    /* Setup/cleanup steps are unguarded: they must run in every shard.
       Only the ones this job actually declares - the sets cover all jobs. */
    check(
      job + ": manifest lists the job's declared shared steps",
      Array.isArray(mj.shared) && mj.shared.length > 0,
      mj.shared
    );
    const shared = [...new Set(mj.shared || [])];
    const missingShared = [];
    for (const name of shared) {
      const seen = stepRuns(name);
      if (seen.length !== expected.length) {
        missingShared.push({ name, seen });
      }
    }
    check(
      job + ': setup and cleanup ran in every shard',
      missingShared.length === 0,
      missingShared
    );
  }

  const failed = results.filter(r => !r.ok);
  log('');
  log(
    (failed.length ? 'FAIL' : 'PASS') +
      ' - ' +
      (results.length - failed.length) +
      '/' +
      results.length +
      ' gates'
  );
  if (failed.length) {
    process.exitCode = 1;
  }
}

run().catch(e => {
  log('PROBE-ERROR: ' + (e && e.message));
  process.exitCode = 1;
});
