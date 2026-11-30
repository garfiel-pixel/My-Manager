#!/usr/bin/env node
/* Read the central client-error logbook from a terminal.
 *
 *   node tools/errors-view.cjs                 # production, open rows
 *   node tools/errors-view.cjs --status all    # open + closed
 *   node tools/errors-view.cjs --status closed --limit 50
 *   node tools/errors-view.cjs --page /calculator.html
 *   node tools/errors-view.cjs --kind handled        # refusals, not crashes
 *   node tools/errors-view.cjs --q blockwall
 *   node tools/errors-view.cjs --local         # the local wrangler D1 copy
 *   node tools/errors-view.cjs --json          # machine-readable rows
 *
 * Read-only on purpose: closing and reopening happen on the owner-only
 * /errors page, where the change is attributed and cannot be mistyped here.
 * This needs an authenticated wrangler session (same as the migration guard).
 */
'use strict';

const { execFileSync } = require('child_process');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DB = 'my-manager-db';

const args = process.argv.slice(2);
function has(flag) {
  return args.indexOf(flag) !== -1;
}
function value(flag, fallback) {
  const i = args.indexOf(flag);
  if (i === -1 || i + 1 >= args.length) {
    return fallback;
  }
  return args[i + 1];
}

const statusFilter = String(value('--status', 'open')).toLowerCase();
const wanted = statusFilter === 'closed' || statusFilter === 'all' ? statusFilter : 'open';
const limit = Math.max(1, Math.min(1000, parseInt(value('--limit', '100'), 10) || 100));
const page = value('--page', '');
const kind = String(value('--kind', '')).toLowerCase();
const q = value('--q', '');
const local = has('--local');
const asJson = has('--json');

function sqlString(s) {
  return (
    "'" +
    String(s)
      .replace(/'/g, "''")
      .replace(/[\u0000-\u001f]/g, ' ') +
    "'"
  );
}

const where = [];
if (wanted !== 'all') {
  where.push('status = ' + sqlString(wanted));
}
if (page) {
  where.push('page = ' + sqlString(page));
}
if (kind) {
  where.push('kind = ' + sqlString(kind));
}
if (q) {
  const like = sqlString('%' + q + '%');
  where.push(
    '(msg LIKE ' +
      like +
      ' OR action LIKE ' +
      like +
      ' OR page LIKE ' +
      like +
      ' OR kind LIKE ' +
      like +
      ')'
  );
}
const clause = where.length ? ' WHERE ' + where.join(' AND ') : '';
const sql =
  'SELECT id, ts, last_seen, page, action, msg, occurrences, status, closed_ts, closed_by, version, kind ' +
  'FROM client_errors' +
  clause +
  ' ORDER BY last_seen DESC LIMIT ' +
  limit;

// Run wrangler's own entry point with the Node binary, NOT through the shell.
// On Windows a `shell: true` spawn splits a --command carrying spaces/quotes
// before wrangler sees it (seen 2026-11-30: "Execute a command or SQL file"),
// and `--file` returns only an execution summary, not the SELECT rows. Calling
// the JS bin directly passes the SQL as ONE argv element and keeps the rows.
const wranglerBin = path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
let out = '';
try {
  out = execFileSync(
    process.execPath,
    [wranglerBin, 'd1', 'execute', DB, local ? '--local' : '--remote', '--json', '--command', sql],
    { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  );
} catch (e) {
  const msg = (e.stdout || '') + (e.stderr || '');
  console.error('could not read the logbook:', msg.trim().slice(0, 600));
  process.exit(1);
}

// wrangler prints a progress banner ("✔ Checking if file needs uploading ...")
// BEFORE the --json payload, so parse from the first bracket, not the start.
let parsed = null;
const arrStart = out.indexOf('[');
if (arrStart !== -1) {
  try {
    parsed = JSON.parse(out.slice(arrStart));
  } catch (e) {
    /* try the object form below */
  }
}
if (parsed === null) {
  const objStart = out.indexOf('{');
  if (objStart !== -1) {
    try {
      parsed = JSON.parse(out.slice(objStart));
    } catch (e) {
      /* handled below */
    }
  }
}
let rows = [];
if (parsed === null) {
  console.error('could not parse the D1 response:');
  console.error(out.slice(0, 600));
  process.exit(1);
}
const first = Array.isArray(parsed) ? parsed[0] : parsed;
rows = (first && first.results) || [];

if (asJson) {
  console.log(JSON.stringify(rows, null, 2));
  process.exit(0);
}

if (!rows.length) {
  console.log('No ' + (wanted === 'all' ? '' : wanted + ' ') + 'client errors recorded.');
  process.exit(0);
}

function pad(s, n) {
  s = String(s === undefined || s === null ? '' : s);
  return s.length >= n ? s.slice(0, n) : s + ' '.repeat(n - s.length);
}

console.log(
  pad('STATUS', 7) +
    pad('KIND', 11) +
    pad('OCC', 5) +
    pad('PAGE', 24) +
    pad('ACTION', 24) +
    'LAST SEEN / MESSAGE'
);
console.log('-'.repeat(120));
rows.forEach(function (r) {
  const when = String(r.last_seen || '')
    .replace('T', ' ')
    .slice(0, 19);
  console.log(
    pad(r.status, 7) +
      pad(r.kind || 'exception', 11) +
      pad(r.occurrences, 5) +
      pad(r.page, 24) +
      pad(r.action, 24) +
      when +
      '  ' +
      String(r.msg || '').replace(/\s+/g, ' ')
  );
});
const openCount = rows.filter(function (r) {
  return r.status === 'open';
}).length;
console.log('-'.repeat(120));
console.log(
  rows.length + ' row(s) shown, ' + openCount + ' open. Close or reopen them on /errors.'
);
