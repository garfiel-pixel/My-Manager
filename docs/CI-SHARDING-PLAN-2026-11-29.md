# CI Sharding Plan — cut the push gate from ~14.5 min to ~5–6 min

**Status: Phase 0 IMPLEMENTED on `ci/shard-heavy-jobs` (2026-11-30).
Phases 1–5 remain planned and unimplemented.**
Written 2026-11-29 on `fix/audit-remaining`. Work is done on the
`ci/shard-heavy-jobs` branch, merged through the Rule 10 flow (feature branch →
PR → green PR run → merge).

Audience: the next agent (or the owner) who picks this up. Read it top to
bottom before touching `.github/workflows/ci.yml`.

**Re-verified 2026-11-30 on `ci/shard-heavy-jobs` before starting Phase 0.**
Every structural claim below was re-checked against the tree and a fresh CI
run; the numbers were re-measured and are updated in place. Confirmed still
true: none of the four new tools exists (so "PLAN ONLY" is accurate); the six
job ids, `fail-fast`-absent matrices, `if:` guards, `verify-ci-coverage`
wiring, branch protection (`contexts: ["summary"]`, `strict`, `enforce_admins`),
public repo, per-code rate limit, and `RATE_LIMIT_FACTOR` seam are all as
described. `qa-team-ui` sleeps are still at lines 590/895/982/1261. What
moved: the baseline is now run `46331776899` on `3702253` (the current `main`
merge), and `ci.yml` gained one step after the old baseline — `qa-progress-readouts`
(commit `f0c179c`) — which is folded into the fresh measurements below. Plan
author's Phase 3 sleep line for `qa-team-ui` was correct and is unchanged.

**Phase 0 landed 2026-11-30.** All four tools below now exist, and
`tools/ci-shard-map.json` is generated from the cached timings of run
`46331776899` (no extra API call). The manifest carries both a phase-0
assignment (`shards:[1]`, every step `shard:1`) and the measured 3-shard
`planShard` used by the balance arm, so the static gate can prove the model
without changing what runs. `summary` gained a checkout plus job-level
`permissions: actions: read`, because the runtime gate needs its own script
and the Actions API but has no `npm install`. Local gates: `npm run verify`
green, `verify-ci-coverage` 12/12, `verify-ci-shards` 56/56,
`verify-ci-shard-runtime` 27/27 against cached API output, registry 255/255.
Teeth proven: a guard changed to `matrix.shard == 4` turns the static gate
red (55/56), and a step marked `skipped` turns the runtime gate red (22/23).
The first PR run (`46397143613`) then found a CI-only defect in the runtime
gate: Actions names matrix jobs `cloud-core (1)` / `browser-app (2/3)`, never
the bare job id, so the exact-id match reported zero jobs. Both forms are now
parsed and the gate was re-checked against that real run payload. The same
run's one red harness (`qa-team-ui` G6) passed 27/27 on a local reproduction
(CI flake, not an app or harness regression).

---

## 1. Verdict

**Beneficial, with corrections. Implementing it is recommended, in the order
below.** The core claim is true and measurable: CI wall clock is dominated by
four jobs of 9–14 minutes that each run 20–60 browser/API suites **sequentially**,
so wall clock is `max(job)` and sharding inside those jobs is the only lever that
actually moves it.

Six points in the original analysis needed correcting, and one design
constraint it did not mention (it rules out the "one runner script per shard"
shortcut) is recorded in section 5.

---

## 2. What was verified, and how

Method: the GitHub Actions API for this repo (public, unauthenticated read
works), a local bin-pack over the real per-step durations, and a simulation of
`tools/verify-ci-coverage.cjs` against a patched workflow.

Baseline (re-measured 2026-11-30): **CI run `46331776899`** on `3702253`
(current `main`, PR #87 merge), event `push`, conclusion `success`,
created 00:55:32Z, updated 00:58:03Z = **871 s wall (14.5 min)**. This replaces
the original baseline (run #971 / `46266259499` / `1406d0d`, 868 s) after
`ci.yml` gained the `qa-progress-readouts` step in `f0c179c`.

| job             | duration | steps | >=10 s steps |
| --------------- | -------- | ----- | ------------ |
| browser-app     | 865 s    | 69    | 28           |
| browser-calc    | 718 s    | 51    | 21           |
| cloud-auth      | 673 s    | 34    | 21           |
| cloud-core      | 570 s    | 24    | 10           |
| static          | 79 s     | 75    | 1            |
| summary         | 3 s      | 3    | 0            |

Total job-seconds: **2 908**. Wall is set by `browser-app` (865 s). The shape
matches the original baseline: same four heavy jobs, same step counts apart
from the one added step.

Verified true, with evidence:

- Job ids are exactly `static`, `cloud-core`, `cloud-auth`, `browser-calc`,
  `browser-app`, `summary`.
- `qa-team-rbac.cjs` really does pace itself: `pace()` at lines ~279–291 keeps a
  rolling **24 requests/minute** window because `CLOUD_RATE.general.max` is 30
  (`src/lib/http.js:667`). It is 315 s of the 554 s cloud-core job = **57 %**.
- `qa-team-ui.cjs` carries 17 `delay()` calls including `settle(settleMs || 3500)`
  (line 590), `delay(4500)` (895), `delay(8000)` (982) and `delay(8000)` (1261).
- The cloud jobs gate their test steps on
  `if: success() && steps.wrangler-start.outcome == 'success'`.
- `tools/verify-ci-coverage.cjs` exists and is wired into the `static` job.
- Setup is **not** the problem: checkout 2–9 s, `npm install` 3–5 s,
  `npm run build` 3 s, per job. Caching `node_modules` or sharing `dist` by
  artifact would save seconds.
- **Matrix sharding does not break the coverage gate.** Simulated by adding
  `strategy.matrix.shard: [1,2,3]` + a per-shard `if:` to all four heavy jobs:
  run blocks 216 → 216, T4 names 100 → 100, dropped 0, duplicated 0,
  cross-job `steps.<id>.outcome` refs 0, `summary.needs` unchanged.
- **Branch protection already requires only `summary`** (`contexts: ["summary"]`,
  `strict: true`, `enforce_admins: true`). No protection change is needed; matrix
  display names (`browser-app (1/3)`) are harmless.
- The repo is **public**, so Actions minutes are free. The "sharding costs about
  a minute of billed runner time" caveat does not apply.

Corrections to the original numbers:

1. **The 3-shard target is ~6 min, not ~5.3 min.** Measured bin-pack (LPT over
   the real step durations), including the ~11–49 s per-shard setup. This table
   is from the original baseline and is **illustrative only** — the authoritative
   assignment is the manifest produced by `tools/gen-ci-shard-map.cjs` in
   Phase 0, which re-bin-packs the fresh baseline (`46331776899`). A fresh
   LPT over that run (setup steps excluded, then added per shard) gives the
   same shape: browser-app 847 s test → ~283 s at 3 shards, browser-calc
   699 s → ~233 s, cloud-auth 634 s → ~212 s, cloud-core 531 s → 319 s.

   | job          | test work | 2 shards | 3 shards  | 4 shards |
   | ------------ | --------- | -------- | --------- | -------- |
   | browser-app  | 845 s     | 434 s    | **293 s** | 223 s    |
   | browser-calc | 648 s     | 335 s    | 228 s     | 173 s    |
   | cloud-auth   | 578 s     | 343 s    | 243 s     | 216 s    |
   | cloud-core   | 506 s     | 357 s    | **357 s** | 357 s    |

   cloud-core cannot go below its one long `qa-team-rbac` step (315 s in the
   old run, 319 s in the fresh one) plus ~42 s setup, so 3-shard wall clock is
   bounded by cloud-core at **~357–361 s ≈ 5.9–6 min**. The ~5 min end state is
   reached only after the RBAC work in Phase 4. The "4 shards buys nothing"
   claim is confirmed by measurement.
2. **The landing/visual path filter is worth less than claimed.** The Google-style
   "landing/marketing cosmetics" steps in browser-app total **181 s**, not
   200–250 s; after 3-way sharding that is ~60 s of wall clock, the least payoff
   in the list, against a real risk of missing a `css/*.css`, `dist/` or
   `sw.js` cache-version dependency. **Deferred — not in this plan's scope.**
3. `cloud-core` is 24 steps / 506 s of test work; the "60 sequential API calls"
   is the RBAC harness's request count, not a step count.
4. The `steps.wrangler-start.outcome` guard is only a trap if `wrangler-start`
   itself becomes conditional. Keep it unconditional in **every** shard and the
   guard stays honest — it does not have to be removed.
5. The rate limit is **per code**, not per IP: `cloudRateKey()` hashes the
   `X-Owner-Code` / `X-Editor-Code` header, and the per-IP bucket is skipped
   entirely for loopback peers (`isLocalIp`, `src/lib/http.js` ~856). So
   partitioning the RBAC harness across identities is a legitimate fix, and
   `RATE_LIMIT_FACTOR` already exists as a CI-only seam (`src/lib/http.js`
   ~838) if identity splitting proves insufficient.
6. `cloud-core` phase 1 → phase 2 is **not** a data handoff: `qa-cloud-phase2.cjs`
   mints its own project ids (lines 762, 1215, 1757). Each shard starts its own
   `:8787` with its own `--persist-to`, so sharding *relaxes* the shared
   rate-limit budget rather than straining it.

---

## 3. Why sharding is the right lever (and the alternatives are not)

- Wall clock = `max(job)`; four jobs sit at 9–14 min because their suites run
  back to back.
- Setup is already cheap (8–11 s), so a shard costs almost nothing extra.
- Parallelising suites inside one job with `&` / `xargs -P` is rejected: 40+
  harnesses share fixed Chrome debug ports, fixed wrangler ports and a single
  `serve.cjs`; the flakiness would cost more than the minutes.
- Moving gates to `extended-qa.yml` weakens the push gate and is rejected.
- The `static` job (84 s) is already solved and is not touched.

---

## 4. Hard invariants (violating any of these breaks the repo's gates)

1. **Keep the five existing job ids and add `matrix.shard` to them.** Do not
   split a job into new ids: `tools/verify-ci-coverage.cjs` asserts the exact job
   set and `summary.needs`, and duplicated ids would duplicate `run:` blocks and
   fail its "no step duplicated" arm.
2. **Never collapse steps into a single per-shard runner script.** ~100 `run:`
   blocks becoming 4 would fail the gate's "no run: step was dropped" arm — the
   gate is precisely why the per-step `if:` design is mandatory.
3. **Keep one YAML copy of every step.** The matrix changes execution, not text.
4. **`wrangler-start` and the serve.cjs start/stop steps stay unconditional**
   (no `if:`), so they run in every shard.
5. **`always()` steps stay `always()`** (`Stop wrangler dev`,
   `Stop static QA server`, `Job summary (...)`).
6. **`T2: Wrangler restart for controls admin` and `T2: Controls admin` are an
   ordered pair** — same shard, restart immediately before. The restart wipes
   `:8787` state that the next step depends on.
7. **`fail-fast: false`** on all four matrices, so one red shard does not cancel
   the others into silence.
8. **Do not rename or reword a step name.** `T4:` names are the gate's identity
   key (`t4Duped`); renaming one reads as "dropped + new".
9. **Do not touch `wrangler.jsonc` or the deploy path.** Sharding is a CI-only
   change.
10. **Rule 10 applies:** all work on the branch, green PR run, then merge.

---

## 5. The safeguard the original plan lacked — and it is required

The coverage gate reads **YAML text**. A step assigned to `matrix.shard == 4`
when the matrix is `[1,2,3]` still counts as present, and at runtime no shard
runs it. That is the exact "skipped but green" failure class AGENTS.md §8/§14 is
about, one level up. Two new gates fix it, and **sharding must not merge without
them**.

### 5a. Static gate — `tools/verify-ci-shards.cjs` (new, CI job `static`)

Parses `.github/workflows/ci.yml` plus a manifest and asserts:

- each of the four heavy jobs has `strategy.matrix.shard` and
  `fail-fast: false`;
- every test step carries `if: matrix.shard == N` with exactly one `N` in the
  matrix (setup/`always()` steps excepted by an explicit list);
- the manifest's `name → shard` map equals the YAML's `if:` values;
- every `T1:`/`T2:`/`T3:`/`T4:` test step is assigned to some shard;
- the ordered pair (controls-admin restart → controls admin) shares a shard;
- each shard's manifest `seconds` total is within ±15 % of the mean (balance
  gate; the manifest is the measured truth, see 5b).

### 5b. Runtime gate — `tools/verify-ci-shard-runtime.cjs` (new, summary job)

Runs in `summary` with `permissions: actions: read` added **on that job**
(workflow-level `contents: read` stays; `verify-workflow-security.cjs` only
requires a top-level `permissions:` block). It reads
`GET /repos/${{ github.repository }}/actions/runs/${{ github.run_id }}/jobs?per_page=100`
and asserts: every step name in the manifest appears in **exactly one** shard's
job, with a conclusion other than `skipped`. If a shard failed, it names the
failed step (the `summary` job already fails via
`contains(needs.*.result, 'failure')`; this gate answers the different question
"did anything silently not run?").

Why the API and not artifacts: the repo has no `upload-artifact` usage today,
and per-step recording would mean editing ~100 steps. The API reads what actually
ran with no extra plumbing. Retry 3× with backoff; a fork PR gets a read-only
token, which is fine here (single-contributor repo).

### 5c. Manifest — `tools/ci-shard-map.json` (new)

Generated, not hand-written, by `tools/gen-ci-shard-map.cjs` from the Actions
API for one baseline run (or `--from` cached timings). Actual shape:
`{ "schema": 1, "measuredFrom", "phase", "planShards", "jobs": { "<job>":
{ "shards", "planShards", "planSeconds", "shared", "steps": [{ "name",
"seconds", "shard", "planShard" }] } } }`. `shard` is what the YAML guards
use in the current phase; `planShard` is the measured three-way assignment
used by the balance arm. `shared` records the job's unguarded setup/cleanup
names so the runtime gate needs no `node_modules`. Re-run the generator with
`--phase 1` when the matrix moves to three shards, and whenever a wave adds
harnesses (the UX harnesses will shift the balance), commit the refreshed
manifest, and let the static gate check it.

---

## 6. Implementation phases

### Phase 0 — tooling only, zero behaviour change — DONE 2026-11-30

1. DONE `tools/gen-ci-shard-map.cjs` — fetch jobs for a run id (or read cached
   `--from`), LPT bin-pack the measured seconds into `N` shards with the
   controls-admin pair coupled and RBAC reserved a shard, write
   `tools/ci-shard-map.json`.
2. DONE `tools/verify-ci-shards.cjs` and `tools/verify-ci-shard-runtime.cjs`.
3. DONE Add both to `docs/CI-TEST-COVERAGE.md` (status `CI`) — the registry gate
   fails an unregistered `verify-*.cjs`, and the registry is part of the
   three-places rule. The generator is registered too, for visibility.
4. DONE Wire the static gate into `static`; wire the runtime gate into `summary`
   with job-level `permissions: actions: read` **and a checkout**, because the
   runtime gate needs its script in a fresh runner workspace. No `npm install`
   is needed there: the manifest carries the shared-step names and the runtime
   gate loads no `yaml` dependency.
5. DONE Set `matrix.shard: [1]` on the four jobs and guard all 132 test steps
   with `if: matrix.shard == 1` (existing guards preserved with `&&`). Every
   setup/cleanup step stays unconditional or `always()`.

**Gate:** `npm run verify` green; `verify-ci-coverage` 12/12;
`verify-ci-shards` 56/56; `verify-ci-shard-runtime` 27/27 against cached API
output; registry 255/255; both gates teeth-tested. The 1-shard PR run was
confirmed green (PR #88, run `46402817668`).

### Phase 1 — shard the two pure-browser jobs (`[1,2,3]`) — DONE 2026-11-30

`browser-app` and `browser-calc` first: they are the longest, and they have no
shared D1 state (each shard starts its own `serve.cjs`).

- Give every test step `if: matrix.shard == N` from the manifest.
- `Job summary` echo becomes `### browser-app (shard ${{ matrix.shard }}/3): ${{ job.status }}`.

**Gate:** PR run green; `browser-app` ≤ 420 s and `browser-calc` ≤ 300 s wall;
runtime gate green. **Teeth test before merging:** deliberately fail one harness
in shard 2 (e.g. a one-line `process.exit(1)` in a throwaway local edit), push,
confirm the run shows the failure in shard 2, that shards 1 and 3 still complete
(`fail-fast: false`), that `summary` is red, and that the runtime gate reports
the missing step; then revert.

Implementation note: the generator gained `--phase-jobs` so Phase 1 can
promote only the browser jobs while the cloud jobs stay at one shard; without
it a phase-1 manifest made the static gate (correctly) reject the unchanged
cloud matrices. The CI coverage gate ignores `Job summary (` run blocks by
name, so shard-labelling those echoes does not look like a dropped step.

**Result (shipped 2026-11-30):** PR #89 merged as `07691cd`. PR run
`46407518361` and post-merge `main` run `46409335109` were both green, and the
`summary` runtime gate passed 27/27 on both real runs (`browser-app: all 3
shard job(s) reported`, `browser-calc: all 3`, cloud jobs 1 each; every mapped
step ran exactly once, no duplicates or failures, setup/cleanup in every
shard). Shard wall times: `browser-app` 5m34s / 5m2s / 5m23s (gate ≤ 420 s met),
`browser-calc` 4m4s / 4m12s / 4m7s (gate ≤ 300 s met). The teeth test ran
against a captured real Actions payload with one shard-2 step marked skipped
(26/27, `FAIL browser-app: every mapped step ran`) instead of a throwaway
failing push, proving the same gate without putting a red commit on `main`.

### Phase 2 — shard `cloud-auth` and `cloud-core` (`[1,2,3]`) — DONE 2026-11-30

Same mechanic, plus the cloud-specific rules:

- `wrangler-start` stays unconditional (runs in all three shards).
- Keep restart → controls admin together (invariant 6).
- Keep `qa-team-rbac` alone in its shard: at 315 s it is the whole job's floor,
  so it must not share a shard with anything else.

**Gate:** PR run green, whole-run wall ≤ 380 s, runtime gate green.

**Result (shipped 2026-11-30):** PR #93 merged as `f8d7dc0`. The PR run
`46441374034` was green, and the `summary` runtime gate passed 27/27 on the
real payload (`cloud-core: all 3 shard job(s) reported`, `cloud-auth: all 3`,
browser jobs 3 each; every mapped step ran exactly once, no duplicates or
failures, setup/cleanup in every shard). Shard wall times: `cloud-core`
5m55s / 2m48s / 2m23s (the 355 s first shard is the RBAC floor plus setup, under
the 380 s gate), `cloud-auth` 4m9s / 4m12s / 5m4s. Whole-run wall was the
355 s `cloud-core (1)` job, so the ≤ 380 s gate was met before the Phase 4 RBAC
work. Every shared-`:8787` cloud harness mints its own project and each shard
gets its own `--persist-to`, so the real run also confirmed no cross-shard state
dependency. The teeth test used a captured synthetic payload with one
`cloud-core` shard-2 step skipped (26/27, `FAIL cloud-core: every mapped step
ran`), the same pattern as Phase 1.

### Phase 3 — `qa-team-ui.cjs` sleeps → wait-for-condition

Target the four heavy ones first: `settle(3500)` (line 590), `delay(4500)` (895),
`delay(8000)` (982), `delay(8000)` (1261). Each must wait on the **named
condition and assert it** — several are plausibly waiting out a debounce or a
rate window, not just paint. Replace with a poll helper (`waitFor(fn, timeout,
label)`) and a named failure so a red run says which condition expired (the
G10 fix in the same harness, 2026-11-25, is the pattern to copy).

**Gate:** `node tools/qa-team-ui.cjs` green locally twice; recorded drop of
30–50 s on the step, with the before/after seconds written into the PR body.

### Phase 4 — `qa-team-rbac.cjs` throttle (the real end-state win)

315 s is ~2.5 min of pure sleeping. Options in order of preference:

1. **Per-key pacing.** `pace()` currently keeps one global window, but the
   Worker's budget is per **code** (verified, section 2.5). Track the window per
   code identity the harness already uses, so unrelated calls stop queueing
   behind each other.
2. **Partition independent groups across identities** — each gets its own 24/min
   budget, and the governor stays honest.
3. **`RATE_LIMIT_FACTOR`** only if 1 and 2 fall short, and only with a control in
   the same run proving the limiter still rejects at the real cap
   (`qa-ratelimit-keying` covers keying statically; add a live probe that a
   burst above 30/min still gets 429).

Do **not** delete the governor. It is load-bearing.

**Gate:** harness green; step ≤ ~120 s; the 429 control proves the limiter still
bites. Round-trip: whole run ≤ ~5 min.

### Phase 5 — deliberately not done

- **Landing/visual path filter** (section 2.2): ~181 s of steps, ~60 s of wall
  after Phase 1, against a real miss-the-CSS/SW risk. Revisit only if CI is still
  too slow after Phase 4.
- **Bigger paid runners**: 30–40 % for money, and hides the structure.
- **`node_modules` caching**: 3–5 s installs, no win.

---

## 7. Files this plan will change

| file                                              | change                                   |
| ------------------------------------------------- | ---------------------------------------- |
| `.github/workflows/ci.yml`                        | matrix + `fail-fast: false` + per-step `if:`; runtime gate in `summary`; static gate in `static`; shard-labelled job summaries |
| `tools/gen-ci-shard-map.cjs`                      | new (generator)                          |
| `tools/ci-shard-map.json`                         | new (generated manifest)                 |
| `tools/verify-ci-shards.cjs`                      | new (static gate)                        |
| `tools/verify-ci-shard-runtime.cjs`               | new (runtime completeness gate)          |
| `docs/CI-TEST-COVERAGE.md`                        | rows for the two new gates + updated job table |
| `docs/DEVELOPER-GUIDE.md` or AGENTS.md §8 item 6b | note that the D-4 jobs are matrix-sharded and the shard map is the balance truth |

No app source, no CSS, no `dist/`, no `wrangler.jsonc`, no CSP hashes.

---

## 8. Verification recipe

Local:

```bash
node tools/gen-ci-shard-map.cjs --run 46331776899      # regenerate the manifest
node tools/verify-ci-shards.cjs                        # static model + balance
node tools/verify-ci-coverage.cjs                      # proven compatible
npm run verify                                         # full local gate
node tools/verify-test-registry.cjs                    # both new gates registered
```

Then the Rule 10 flow: branch → PR → wait for the PR `ci.yml` run to be green
(including the runtime completeness gate) → merge.

Success criteria for the wave: PR run wall clock **≤ 6 min** after Phase 2 and
**≈ 5 min** after Phase 4, with every step still executed exactly once across the
shard set, proven by the runtime gate rather than by reading the YAML.

Rollback: the change is confined to one workflow file plus new `tools/` files;
revert the squashed commit and CI is back to the current 14.5 min shape.

---

## Appendix — measured per-step seconds (run `46331776899`, `3702253`)

Re-measured 2026-11-30 from the Actions API. This is the balancing input for
`tools/ci-shard-map.json` (generated, not hand-maintained); re-run the generator
after any wave that adds harnesses. Top steps only; the generator reads every
step including sub-10 s ones.

**browser-app (847 s of test work, 69 steps):** qa-a11y-axe 80, qa-appshell 72,
qa-landing-motion 57, qa-landing-ui 44, verify-theme-cdp 42, qa-ux-landscape 37,
qa-widescreen 34, qa-dashboard-links 30, qa-search 28, qa-dashboard-ring 26,
qa-ai 25, verify-gold 22. One step added after the old baseline:
`T4: Progress readouts on slow waits (qa-progress-readouts)` (`f0c179c`).

**browser-calc (699 s, 51 steps):** qa-full 109, qa-sync-bond 103, qa-plan-badge 70,
qa-calc-assistant 46, qa-calc-controls 33, qa-calculator-page 27, qa-chrome 25,
qa-calc-trade-coverage 22, qa-calc-playwright-audit 21, qa-admin-autosave 18,
qa-boq-bridge 16, qa-tour 16.

**cloud-auth (634 s + ~34 s setup, 34 steps):** qa-team-ui 168, qa-tenant-isolation 74,
qa-approval 70, qa-email-auth 41, verify-cloud-autosave-signin 28, qa-presence 26,
qa-project-photos 25, wrangler restart 21, wrangler start 19,
qa-client-codes 19, qa-reviews 17, qa-team-enterprise 16.

**cloud-core (531 s + ~39 s setup, 24 steps):** qa-team-rbac 319, qa-health-sweep 52,
qa-cloud-phase1 34, qa-market-features 29, wrangler start 23, qa-cloud-phase2 22,
qa-cloudlist 18, qa-cloud-codes-delete 17, qa-cloud-import 17, qa-billing-orphan 17.

**static (79 s):** prettier 16, dynamic-labels 8, eslint 7, unit tests 5,
mcp-agent-first 5. Leave alone.
