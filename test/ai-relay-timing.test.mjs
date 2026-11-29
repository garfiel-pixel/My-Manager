/* 2026-11-29 - the assistant looked hung and then said "This question needs
   reasoning beyond local lookup" on an enterprise account. The chain was:

     1. every pool attempt used the full 30s BYO timeout, and the ladder can
        chain several attempts;
     2. the browser's own relay timeout is 30s, so it abandoned a request the
        Worker was still working on;
     3. the client then fell back to a DIRECT provider call with an EMPTY key,
        got 401, and reported it as "your question is too hard".

   These guards keep the two clocks ordered and stop the empty-key fallback. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const proxy = fs.readFileSync(path.join(ROOT, 'src/ai-proxy.js'), 'utf8');
const client = fs.readFileSync(path.join(ROOT, 'js/mmgr-ai.js'), 'utf8');

function constant(src, name) {
  const m = new RegExp('const ' + name + ' = (\\d+);').exec(src);
  assert.ok(m, name + ' must be a literal constant');
  return Number(m[1]);
}

test('the pool answers inside the browser window, with room to spare', () => {
  const clientTimeout = 30000; // the relay post's timeoutMs in mmgr-ai.js
  const budget = constant(proxy, 'POOL_BUDGET_MS');
  const attempt = constant(proxy, 'POOL_ATTEMPT_TIMEOUT_MS');
  const openRouter = constant(proxy, 'OPENROUTER_TIMEOUT_MS');
  const edge = constant(proxy, 'WORKERS_AI_TIMEOUT_MS');
  assert.ok(budget < clientTimeout, 'pool budget must be under the client timeout');
  assert.ok(attempt <= budget, 'a single attempt cannot outlast the budget');
  assert.ok(budget + edge < clientTimeout, 'pool + Workers AI must still fit the window');
  // 2026-11-29: OpenRouter joined the no-key chain. Every rung is bounded, so
  // a slow second provider cannot push the answer past the browser's wait.
  assert.ok(
    budget + openRouter + edge < clientTimeout,
    'pool + OpenRouter + Workers AI must fit the whole window'
  );
});

test('the pool ladder is called with the budget', () => {
  assert.match(proxy, /poolAttempt\(pool, body\.messages, poolLadder, POOL_BUDGET_MS\)/);
});

test('the relay post does not blind-retry past its own timeout', () => {
  const at = client.indexOf("ns.Net.post('/api/ai/chat'");
  assert.ok(at > -1, 'relay post not found');
  const block = client.slice(at, at + 900);
  assert.match(block, /maxRetries: 0/, 'the model ladder is the retry policy');
});

test('a relay timeout never degrades to a direct call with an empty key', () => {
  const at = client.indexOf('async function providerAttempt(');
  assert.ok(at > -1, 'providerAttempt not found');
  const fn = client.slice(at, client.indexOf('async function callProviderWithFallback('));
  const catchAt = fn.indexOf('return direct();');
  assert.ok(catchAt > -1, 'the direct fallback should still exist for a real key');
  assert.match(
    fn.slice(0, catchAt),
    /if \(!key\) \{/,
    'the empty-key case must throw a timeout, not call the provider'
  );
  assert.match(fn, /err\.status = 504/);
});

test('a paying account is never told to move to the Cloud tier', () => {
  const at = client.lastIndexOf('if (!out.length) {');
  assert.ok(at > -1, 'the final fallback not found');
  const block = client.slice(at, at + 900);
  assert.match(block, /isPaidAccount\(\)/, 'the fallback copy must be tier-aware');
  assert.match(client, /function isPaidAccount\(\)/);
});
