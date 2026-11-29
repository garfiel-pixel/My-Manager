/* AUDIT 2026-11-29 - date-only values compared as UTC against local day
   boundaries. `new Date('YYYY-MM-DD')` is UTC midnight, so in any zone west of
   UTC a task due TODAY became "overdue" from 19:00 the evening before, and a
   week boundary moved a Sunday's work into the previous week. Nine call sites
   did this while the rest of the app already used Utils.parseDL/isOverdue.

   These are source guards, matching the pattern ai-persona.test.mjs uses: the
   modules are browser IIFEs, so the contract is asserted where it is written. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const FILES = [
  'js/mmgr-render.js',
  'js/mmgr-ai.js',
  'js/mmgr-prompts.js',
  'js/mmgr-pages.js',
  'js/mmgr-state.js'
];

test('no module parses a task date with new Date() for a day comparison', () => {
  const bad = [];
  for (const rel of FILES) {
    read(rel)
      .split(/\r?\n/)
      .forEach((line, i) => {
        // A raw timestamp for duration maths is fine; comparing the Date
        // itself against a boundary is the bug. `.getTime()` is excluded.
        if (
          /new Date\(\s*(t|task|row|m|milestone)\.(endDate|startDate)\s*\)(?!\.getTime)/.test(line)
        ) {
          bad.push(rel + ':' + (i + 1) + '  ' + line.trim());
        }
      });
  }
  assert.deepEqual(bad, [], 'use U.parseDL()/U.isOverdue() instead:\n' + bad.join('\n'));
});

test('the two overdue counts go through U.isOverdue', () => {
  assert.match(read('js/mmgr-ai.js'), /U\.isOverdue\(t\.endDate\)/);
  assert.match(read('js/mmgr-prompts.js'), /U\.isOverdue\(t\.endDate\)/);
});

test('render week windows compare parsed local dates', () => {
  const src = read('js/mmgr-render.js');
  assert.match(src, /const d = U\.parseDL\(t\.endDate\)/);
  assert.match(src, /d && d >= weekStart && d < weekEnd/);
});

test('the milestone timeline compares a parsed local date', () => {
  const src = read('js/mmgr-render.js');
  const fn = src.slice(
    src.indexOf('function renderMilestoneTimeline('),
    src.indexOf('function renderTimelineIndicator(')
  );
  assert.match(fn, /const due = U\.parseDL\(m\.endDate\)/);
  assert.doesNotMatch(fn, /new Date\(m\.endDate\)/);
});

test('pages.addDays formats the LOCAL day, not the UTC one', () => {
  const src = read('js/mmgr-pages.js');
  const fn = src.slice(src.indexOf('function addDays('), src.indexOf('function addDays(') + 900);
  assert.match(fn, /getFullYear\(\)/);
  assert.doesNotMatch(fn, /toISOString\(\)\.slice\(0, 10\)/);
});

test('the streak counts the LOCAL calendar day', () => {
  const src = read('js/mmgr-state.js');
  const fn = src.slice(src.indexOf('function _touchStreak('), src.indexOf('function updateState('));
  assert.doesNotMatch(fn, /toISOString\(\)\.slice\(0, 10\)/);
  assert.match(fn, /getFullYear\(\)/);
});

test('a failed save is exposed and rendered, never silent', () => {
  const state = read('js/mmgr-state.js');
  assert.match(state, /saveFailed: saveFailed/);
  assert.match(state, /_emitSave\('save-failed'\)/);
  assert.match(state, /function _scheduleSaveRetry/);
  const render = read('js/mmgr-render.js');
  assert.match(render, /ns\.State\.saveFailed && ns\.State\.saveFailed\(\)/);
  assert.match(render, /ind\.innerHTML = 'Not saved'/);
});
