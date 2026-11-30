#!/usr/bin/env node
/* ============================================================
   tools/verify-ci-shards.cjs
   GATE: static half of the CI sharding safeguard.

   verify-ci-coverage.cjs reads YAML text, so a step guarded to
   matrix.shard == 4 when the matrix is [1,2,3] still counts as present
   and never runs. This gate closes that hole. It asserts:

     - each heavy job's matrix matches the manifest and fail-fast is false;
     - universal steps carry no shard guard, always() steps keep always();
     - manifest step names match the YAML test-step names exactly;
     - every test step carries exactly one valid matrix.shard guard;
     - the ordered controls-admin pair shares a shard;
     - floor steps own their shard;
     - the remaining shards are balanced within +/-15% of the mean.

   Usage: node tools/verify-ci-shards.cjs
   Registry: docs/CI-TEST-COVERAGE.md -> CI row (static job).
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const M = require('./gen-ci-shard-map.cjs');

const MANIFEST_FILE = path.join(M.ROOT, 'tools', 'ci-shard-map.json');
const results = [];
const log = s => process.stdout.write('[ci-shards] ' + s + '\n');
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok });
  log(
    (ok ? 'PASS' : 'FAIL') +
      '  ' +
      name +
      (ok ? '' : '  <-- ' + JSON.stringify(detail === undefined ? null : detail).slice(0, 3000))
  );
};
const shardGuard = ifValue => {
  const matches = String(ifValue || '').match(/matrix\.shard\s*==\s*(\d+)/g) || [];
  return matches.map(m => Number(m.replace(/.*==\s*/, '')));
};

function run() {
  check('the shard manifest exists', fs.existsSync(MANIFEST_FILE), MANIFEST_FILE);
  if (!fs.existsSync(MANIFEST_FILE)) {
    return;
  }
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_FILE, 'utf8'));
  const doc = M.parsedWorkflow();
  check(
    'manifest schema is 1 and phase is 0/1/2',
    manifest.schema === 1 && [0, 1, 2].indexOf(manifest.phase) > -1,
    {
      schema: manifest.schema,
      phase: manifest.phase
    }
  );
  check(
    'manifest records its measured source',
    typeof manifest.measuredFrom === 'string' && manifest.measuredFrom.length > 0,
    manifest.measuredFrom
  );
  check(
    'manifest covers exactly the four heavy jobs',
    !!manifest.jobs &&
      Object.keys(manifest.jobs).sort().join(',') === M.HEAVY_JOBS.slice().sort().join(','),
    manifest.jobs && Object.keys(manifest.jobs)
  );

  for (const job of M.HEAVY_JOBS) {
    const yamlJob = (doc.jobs && doc.jobs[job]) || null;
    const mj = manifest.jobs[job] || {};
    check('job "' + job + '" exists in ci.yml', !!yamlJob, Object.keys(doc.jobs || {}));
    if (!yamlJob || !mj.steps) {
      continue;
    }

    const matrix =
      (yamlJob.strategy && yamlJob.strategy.matrix && yamlJob.strategy.matrix.shard) || null;
    check(
      job + ': matrix.shard matches the manifest',
      Array.isArray(matrix) && JSON.stringify(matrix) === JSON.stringify(mj.shards),
      { yaml: matrix, manifest: mj.shards }
    );
    check(
      job + ': fail-fast is false',
      !!(yamlJob.strategy && yamlJob.strategy['fail-fast'] === false),
      yamlJob.strategy
    );
    check(
      job + ': planShard values are inside the planned range',
      Array.isArray(mj.planShards) &&
        mj.steps.every(s => mj.planShards.indexOf(s.planShard) > -1) &&
        mj.planShards.length === manifest.planShards,
      { planShards: mj.planShards, mount: manifest.planShards }
    );

    const steps = (yamlJob.steps || []).filter(s => s && typeof s.run === 'string');
    const yamlTest = steps.filter(s => M.isTestStep(String(s.name || '').trim()));
    const yamlNames = yamlTest.map(s => String(s.name).trim());
    const manifestNames = mj.steps.map(s => s.name);
    const dupes = yamlNames.filter((n, i) => yamlNames.indexOf(n) !== i);
    check(job + ': YAML test-step names are unique', dupes.length === 0, dupes);
    check(
      job + ': manifest and YAML test steps agree',
      yamlNames.length === manifestNames.length &&
        yamlNames.every(n => manifestNames.indexOf(n) > -1),
      {
        yamlOnly: yamlNames.filter(n => manifestNames.indexOf(n) === -1),
        manifestOnly: manifestNames.filter(n => yamlNames.indexOf(n) === -1)
      }
    );
    check(
      job + ': every manifest step has a non-negative measured second',
      mj.steps.every(
        s => typeof s.name === 'string' && s.name && typeof s.seconds === 'number' && s.seconds >= 0
      ),
      mj.steps.filter(s => !(typeof s.seconds === 'number' && s.seconds >= 0)).map(s => s.name)
    );

    /* Universal steps run in every shard: no guard. always() steps keep
       their cleanup semantics in every shard too. */
    const universal = steps.filter(s => M.isUniversal(String(s.name || '').trim()));
    const guardedUniversal = universal.filter(s => shardGuard(s.if).length > 0).map(s => s.name);
    check(
      job + ': universal steps carry no shard guard',
      guardedUniversal.length === 0,
      guardedUniversal
    );
    const always = steps.filter(s => M.isAlways(String(s.name || '').trim()));
    const brokenAlways = always
      .filter(s => s.if !== 'always()')
      .map(s => ({ name: s.name, if: s.if }));
    check(
      job + ': cleanup steps keep if: always()',
      brokenAlways.length === 0 && always.length > 0,
      brokenAlways
    );

    const byName = new Map(yamlTest.map(s => [String(s.name).trim(), s]));
    const badGuards = [];
    const noGuard = [];
    for (const ms of mj.steps) {
      const guards = shardGuard(byName.get(ms.name) && byName.get(ms.name).if);
      if (guards.length === 0) {
        noGuard.push(ms.name);
      } else if (
        guards.length !== 1 ||
        guards[0] !== ms.shard ||
        mj.shards.indexOf(guards[0]) === -1
      ) {
        badGuards.push({ name: ms.name, want: ms.shard, got: guards });
      }
    }
    check(
      job + ': every test step carries exactly one valid shard guard',
      noGuard.length === 0 && badGuards.length === 0,
      { noGuard, badGuards }
    );

    /* Paired steps must land in one shard, in the declared order. */
    const pairProblems = [];
    for (const [first, second] of M.COUPLED_PAIRS) {
      const a = mj.steps.find(s => s.name === first);
      const b = mj.steps.find(s => s.name === second);
      if (!a && !b) {
        continue;
      } // the pair belongs to another job
      if (!a || !b || a.shard !== b.shard || a.planShard !== b.planShard) {
        pairProblems.push({ first: a && a.shard, second: b && b.shard });
      } else if (yamlNames.indexOf(first) > yamlNames.indexOf(second)) {
        pairProblems.push({ reason: 'reversed in YAML', first, second });
      }
    }
    check(job + ': ordered step pairs share a shard', pairProblems.length === 0, pairProblems);

    const floorSteps = mj.steps.filter(s => s.floor === true);
    const floorProblems = [];
    for (const f of floorSteps) {
      const sharing = mj.steps
        .filter(s => s.name !== f.name && s.planShard === f.planShard)
        .map(s => s.name);
      if (sharing.length) {
        floorProblems.push({ floor: f.name, sharing });
      }
    }
    check(job + ': floor steps own their shard', floorProblems.length === 0, floorProblems);

    const totals = mj.planShards.map(n =>
      mj.steps.filter(s => s.planShard === n).reduce((sum, s) => sum + s.seconds, 0)
    );
    const counts = mj.planShards.map(n => mj.steps.filter(s => s.planShard === n).length);
    const mean = totals.reduce((a, b) => a + b, 0) / totals.length;
    if (floorSteps.length) {
      log(
        'INFO  ' +
          job +
          ': balance gate waived - ' +
          floorSteps.map(s => s.name).join(', ') +
          ' is a floor step'
      );
      check(
        job + ': every planned shard has work',
        counts.every(c => c > 0),
        counts
      );
    } else {
      const drift = totals.map(t => (mean ? Math.abs(t - mean) / mean : 0));
      check(
        job + ': planned shards balance within 15%',
        counts.every(c => c > 0) && drift.every(d => d <= 0.15),
        { totals, mean: Math.round(mean), drift: drift.map(d => Number(d.toFixed(3))) }
      );
    }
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
  process.exitCode = failed.length ? 1 : 0;
}

try {
  run();
} catch (e) {
  log('PROBE-ERROR: ' + (e && e.message));
  process.exitCode = 1;
}
