/* ============================================================
   BYO-AI-KEY-SESSION-ONLY-v1 STEP-5 , /api/ai/chat relay
   ------------------------------------------------------------
   Stateless forwarder ONLY: the user's key is read from the per-request
   X-User-Api-Key header (or the body apiKey field) for that single request,
   forwarded to the provider endpoint over HTTPS, and never persisted. The
   key is not logged, not written to any binding (KV/D1/secrets), and never
   echoed in any error response. Enforced: max body size + hard upstream
   timeout. Missing key -> 401; bad body -> 400.
   ============================================================ */
import {
  json,
  readSession,
  readJsonBody,
  authEmailConfigured,
  cloudRateAccountCheck
} from './lib/http.js';
import { billingStatusActive, subscriptionActive } from './billing.js';

const AI_PROVIDERS = {
  openai: { url: 'https://api.openai.com/v1/chat/completions', model: 'gpt-4o-mini' },
  // MODEL-FALLBACK-LADDER fast-follow (DIR-5): Anthropic joins the relay so
  // relay-hosted deployments get the same ladder as the direct path. The
  // Messages API authenticates with x-api-key + anthropic-version headers and
  // returns text in content[].text (handled below).
  anthropic: { url: 'https://api.anthropic.com/v1/messages', model: 'claude-3-5-sonnet-latest' },
  // GEMINI-MODEL-FALLBACK-LADDER (DIR-2): the Gemini model name is embedded in
  // the URL path, so the upstream URL is built per request via geminiUrl() ,
  // the static default above is only a fallback. The client drives the model
  // ladder THROUGH this relay (DIR-3): each attempt posts a validated `model`
  // field and the relay forwards to exactly that model; capacity statuses
  // (429/503) pass through with their own status so the client can advance.
  'google-gemini': {
    url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent',
    model: 'gemini-flash-latest'
  },
  // OWNER 2026-11-29: OpenRouter joins the BYO provider set inside the
  // project's AI window. It speaks the OpenAI chat shape (Bearer key,
  // {model, messages}, choices[0].message.content), so the generic branch in
  // the BYO path below handles it unchanged. `openrouter/free` lets the
  // gateway pick a live free model, so a retired id cannot hard-fail a user.
  openrouter: { url: 'https://openrouter.ai/api/v1/chat/completions', model: 'openrouter/free' }
};
// Strict model-id validation: the value is interpolated into the upstream URL
// path, so it must be a plain Gemini model id (letters/digits/dash/dot/underscore
// only , no slashes/colons/query): path-injection guard. Invalid -> default.
const GEMINI_MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
function geminiUrl(model) {
  return 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent';
}
const AI_BODY_LIMIT_BYTES = 262144; // 256 KB max request body
const AI_TIMEOUT_MS = 30000; // hard upstream timeout (BYO key path)
// 2026-11-29 INCIDENT - the pool rung must answer INSIDE the client's window.
// Every pool attempt used the full 30s BYO timeout, and the ladder can chain
// several attempts, so a slow model held the request past the browser's own
// 30s relay timeout. The browser then abandoned a request the Worker was still
// working on, fell back to a direct provider call with an empty key, got 401,
// and reported "needs reasoning beyond local lookup" - which is why the
// assistant looked slow AND useless on a large project context. The pool now
// runs on its own clock: a short per-attempt timeout and a hard budget, after
// which the next rung (or Workers AI) answers.
const POOL_ATTEMPT_TIMEOUT_MS = 10000;
const POOL_BUDGET_MS = 18000;
// OWNER 2026-11-29: OpenRouter is a SECOND provider with its own free
// allowance. When the owner's Google pool keys are all throttled, a paying
// account must not hear "at capacity" while a second free engine is idle.
// `openrouter/free` is the router id: OpenRouter picks whichever free model
// currently has capacity, so a retired or busy model cannot become a single
// point of failure (no hard-coded model id to go stale). The managed key is a
// Worker secret (OPENROUTER_API_KEY), never sent to the browser or echoed in
// a response. A user's own OpenRouter key arrives on the BYO path below.
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const OPENROUTER_MODEL = 'openrouter/free';
const OPENROUTER_TIMEOUT_MS = 5000;
// The whole no-key chain must fit inside the browser's 30s relay window:
// 18s pool + 5s OpenRouter + 4s Workers AI = 27s, with 3s of margin.
const WORKERS_AI_TIMEOUT_MS = 4000;

// The capped reader lives in lib/http.js (T-5): Content-Length check plus a
// running byte budget on the stream - Content-Length alone is not enough
// (string bodies from browsers often omit it).

/* ---- Managed free pool (owner 2026-10-08) ---------------------------------
   The free section runs on the OWNER'S OWN Google keys, held as Worker
   secrets GEMINI_KEY_1..4 - never in the browser, never in D1, never echoed
   in a response (the relay still handles user-supplied keys unchanged).
   This is the LAST rung before the capacity message, and it only fires when
   there is no user key and the free Workers AI binding did not answer:

     user's own key  ->  this pool  ->  OpenRouter  ->  Workers AI  ->  capacity message

   Free accounts get FREE_DAILY_MESSAGE_CAP messages per 24-hour window,
   counted in KV (env.KV, the binding that already exists - no migration).
   Accounts with an active subscription are not capped. The whole free
   section is SIGNED-IN ONLY (owner 2026-10-09): there is no account to count
   an anonymous caller against, so an anonymous request is refused instead of
   riding the free engines. A caller's own key is unaffected.
   The SMALLEST model is used on this rung, and the client's requested model
   is deliberately ignored: a free key's most generous allowance is on the
   lite model, so stepping up would burn the pool faster for no benefit. */
const FREE_POOL_SLOTS = 4;
const FREE_POOL_MODEL = 'gemini-flash-lite-latest';
// OWNER 2026-11-22: "the higher paid tier actually has a proper AI and the
// AI actually runs through an AI". The managed pool used to hand EVERY
// account, paying or not, the weakest lite model. Paying accounts now step up
// on this same no-key rung (the one most people use), while the free tier
// stays on lite.
//
// 2026-11-29 INCIDENT - the pool rung had NO model fallback. company and
// enterprise asked for a Pro model that the pool's free-tier Google keys
// cannot serve (Google retired Pro from the free tier, and the alias the
// step-up named is no longer in the current model list), so all four keys
// failed, Workers AI did not answer, and the TOP-PAYING accounts were told
// "the free built-in AI is at capacity" - a worse outcome than a free user,
// who stayed on lite and got an answer. A model id is not a contract:
// Google retires aliases without notice. So the pool now walks a LADDER and
// steps DOWN on any rejection instead of betting the whole rung on one id.
const POOL_LADDER_FREE = [FREE_POOL_MODEL];
// 2026-11-29 INCIDENT, second cause: leading the pool ladder with Pro spent
// the budget on a model the free-tier pool keys cannot serve, so the TOP
// accounts never reached flash/lite and were told "at capacity". On the
// OWNER-KEY pool the dependable rungs come first: Flash is a proper Gemini
// model (the tier promise), lite is the fallback that always answers. Paid
// callers with THEIR OWN key still step up to Pro in the BYO path below,
// where their own quota pays for it.
const POOL_LADDER_PAID = ['gemini-flash-latest', FREE_POOL_MODEL];
function paidPoolLadder(sub) {
  if (!sub || !subscriptionActive(sub)) {
    return POOL_LADDER_FREE;
  }
  const tier = String(sub.tier || '')
    .trim()
    .toLowerCase();
  // Only the two top tiers ask for Pro; the lower paid tiers start at flash.
  if (tier === 'company' || tier === 'enterprise') {
    return POOL_LADDER_PAID;
  }
  return ['gemini-flash-latest', FREE_POOL_MODEL];
}
// Owner 2026-10-09: five, down from ten - and the number is deliberately
// never advertised. The client shows only the reached-limit line.
const FREE_DAILY_MESSAGE_CAP = 5;
const FREE_QUOTA_TTL_S = 86400; // the window resets 24h after a key's own reset
const FREE_QUOTA_PREFIX = 'aifree:';
// Status for "out of free messages" - deliberately NOT 429/503, which the
// client's model ladder reads as "advance to the next model" and would turn
// one exhausted quota into a burst of retries.
const FREE_QUOTA_STATUS = 402;

// Reads the pool in slot order, skipping any slot the operator never set, so
// 1 to 4 keys all work and adding a 5th is a constant + a secret.
function freePoolKeys(env) {
  const keys = [];
  for (let i = 1; i <= FREE_POOL_SLOTS; i++) {
    const v = env ? env['GEMINI_KEY_' + i] : null;
    if (typeof v === 'string' && v.trim()) {
      keys.push(v.trim());
    }
  }
  return keys;
}

// KV is best-effort the other way: a cache fault must never take the free AI
// down, so an unreadable or missing counter means "allow" (0 used).
async function freeQuotaUsed(env, sub) {
  if (!env || !env.KV || !sub) {
    return 0;
  }
  try {
    const n = parseInt(await env.KV.get(FREE_QUOTA_PREFIX + sub), 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch (e) {
    return 0;
  }
}

async function freeQuotaBump(env, sub, used) {
  if (!env || !env.KV || !sub) {
    return;
  }
  try {
    await env.KV.put(FREE_QUOTA_PREFIX + sub, String(used + 1), {
      expirationTtl: FREE_QUOTA_TTL_S
    });
  } catch (e) {
    /* best-effort accounting; never block an answer on it */
  }
}

// One attempt per key per model, strongest model first. A key that is
// rate-limited, out of quota, revoked or simply wrong costs ONE attempt, so a
// dead key can never take the whole rung down with it. A MODEL that the pool
// keys cannot serve (404 retired alias, 429 quota, 503 overload) only costs
// one rung: the ladder steps down to the next model and tries again, so a
// retired id can never turn a paying account into the capacity message.
async function poolAttempt(keys, messages, ladder, budgetMs) {
  const models = Array.isArray(ladder) && ladder.length ? ladder : [FREE_POOL_MODEL];
  const deadline = Date.now() + (Number(budgetMs) > 0 ? Number(budgetMs) : POOL_BUDGET_MS);
  for (let m = 0; m < models.length; m++) {
    const useModel = models[m];
    // The strongest rung is an OPTIONAL upgrade: ONE key is enough to learn
    // whether this pool can serve it. A refusal costs a single call, then the
    // ladder drops to a model the free keys definitely serve - so an
    // unavailable strong model can never add four wasted calls to every
    // question, and can never fail the whole rung.
    const rungKeys = m === 0 && models.length > 1 ? keys.slice(0, 1) : keys;
    // The optional strong probe gets a short leash: it is a bonus, not the
    // answer, so it must not spend the budget the working rung needs.
    const rungTimeout = m === 0 && models.length > 1 ? 4000 : POOL_ATTEMPT_TIMEOUT_MS;
    for (let i = 0; i < rungKeys.length; i++) {
      const left = deadline - Date.now();
      if (left <= 500) {
        return null; // budget spent: let Workers AI answer instead of stalling
      }
      const ctrl = new AbortController();
      const timer = setTimeout(
        function () {
          ctrl.abort();
        },
        Math.min(rungTimeout, left)
      );
      try {
        const res = await fetch(geminiUrl(useModel), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': rungKeys[i] },
          body: JSON.stringify(aiGeminiPayload(messages)),
          signal: ctrl.signal
        });
        clearTimeout(timer);
        if (!res.ok) {
          continue;
        } // 429 / 503 / 404 / 401 / 403 -> next key, then next model
        const data = await res.json();
        const text = aiExtractText('google-gemini', data);
        if (text) {
          return { text: String(text), model: useModel };
        }
      } catch (e) {
        clearTimeout(timer);
        // network error or timeout: next key
      }
    }
  }
  return null;
}

// OPENROUTER FREE-MODEL FALLBACK (owner 2026-11-29). OpenRouter speaks the
// OpenAI chat shape, so it reuses aiExtractText's default branch. The router
// id hands the prompt to whichever free model has capacity right now; no
// model id is hard-coded, because a fixed id is the failure we just had with
// Google's retired Pro alias. An unset secret, a 401, a 429 or a timeout are
// all a plain miss: the next rung (Workers AI) still gets to answer.
async function openRouterAttempt(env, messages) {
  const key =
    env && typeof env.OPENROUTER_API_KEY === 'string' ? env.OPENROUTER_API_KEY.trim() : '';
  if (!key) {
    return null;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(function () {
    ctrl.abort();
  }, OPENROUTER_TIMEOUT_MS);
  try {
    const res = await fetch(OPENROUTER_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + key,
        'X-Title': 'My MaNaGeR'
      },
      body: JSON.stringify({ model: OPENROUTER_MODEL, messages: messages }),
      signal: ctrl.signal
    });
    clearTimeout(timer);
    if (!res.ok) {
      return null;
    }
    const data = await res.json();
    const text = aiExtractText('openai', data);
    if (!text) {
      return null;
    }
    return { text: String(text), model: (data && data.model) || OPENROUTER_MODEL };
  } catch (e) {
    clearTimeout(timer);
    return null;
  }
}

// OpenAI-style [{role,content}] -> Gemini generateContent payload.
function aiGeminiPayload(messages) {
  let system = '';
  const contents = [];
  (messages || []).forEach(function (m) {
    if (m && m.role === 'system') {
      system += (system ? '\n' : '') + (m.content || '');
    } else if (m && m.content) {
      contents.push({
        role: m.role === 'assistant' || m.role === 'model' ? 'model' : 'user',
        parts: [{ text: m.content }]
      });
    }
  });
  const p = { contents: contents };
  if (system) {
    p.systemInstruction = { parts: [{ text: system }] };
  }
  return p;
}

function aiExtractText(provider, data) {
  if (provider === 'google-gemini') {
    return data &&
      data.candidates &&
      data.candidates[0] &&
      data.candidates[0].content &&
      data.candidates[0].content.parts
      ? data.candidates[0].content.parts
          .map(function (p) {
            return p.text || '';
          })
          .join('')
      : null;
  }
  if (provider === 'anthropic') {
    return data && Array.isArray(data.content)
      ? data.content
          .map(function (c) {
            return c && c.type === 'text' && c.text ? c.text : '';
          })
          .join('')
      : null;
  }
  return (
    data &&
    data.choices &&
    data.choices[0] &&
    data.choices[0].message &&
    data.choices[0].message.content
  );
}

// OpenAI-style [{role,content}] -> Anthropic Messages API payload (mirror of
// mmgr-ai.js anthropicPayload): system split out, max_tokens required.
function aiAnthropicPayload(model, messages) {
  let system = '';
  const msgs = [];
  (messages || []).forEach(function (m) {
    if (m && m.role === 'system') {
      system += (system ? '\n' : '') + (m.content || '');
    } else if (m && m.content) {
      msgs.push({
        role: m.role === 'assistant' || m.role === 'model' ? 'assistant' : 'user',
        content: m.content
      });
    }
  });
  const p = { model: model, max_tokens: 4096, messages: msgs };
  if (system) {
    p.system = system;
  }
  return p;
}
// MCP CONTEXT INJECTION: when the client sends mcpProjectId + mcpCode,
// fetch the project state and inject it into the system prompt so the AI
// can reference real project data (tasks, budget, risks, etc.).
async function buildMcpContext(env, projectId, code) {
  if (!projectId || !code) {
    return '';
  }
  try {
    const key = 'projects/' + projectId + '/latest.json';
    const row = await env.DB.prepare(
      'SELECT latest_r2_key, owner_code_hash, owner_code_salt FROM cloud_projects WHERE project_id = ?'
    )
      .bind(projectId)
      .first();
    if (!row || !row.latest_r2_key) {
      return '';
    }
    // Import cloudReadState
    const { cloudReadState } = await import('./lib/http.js');
    const state = await cloudReadState(env, key, row.owner_code_hash, row.owner_code_salt);
    if (!state) {
      return '';
    }
    // Build a compact context summary
    const tasks = Array.isArray(state.tasks) ? state.tasks : [];
    const budgetLines = Array.isArray(state.budgetLines) ? state.budgetLines : [];
    const risks = Array.isArray(state.risks) ? state.risks : [];
    const issues = Array.isArray(state.issues) ? state.issues : [];
    const meetings = Array.isArray(state.meetings) ? state.meetings : [];
    const weatherLog = Array.isArray(state.weatherLog) ? state.weatherLog : [];
    const totalPlanned = budgetLines.reduce((s, l) => s + (+l.planned || 0), 0);
    const totalActual = budgetLines.reduce((s, l) => s + (+l.actual || 0), 0);
    const completed = tasks.filter(t => t.status === 'completed').length;
    const overdue = tasks.filter(
      t => t.status !== 'completed' && t.endDate && new Date(t.endDate) < new Date()
    ).length;
    const highRisks = risks.filter(
      r => /high/i.test(r.probability || '') && /high/i.test(r.impact || '')
    ).length;
    return [
      '\n## PROJECT DATA (MCP context for project: ' + projectId + ')',
      'Tasks: ' + tasks.length + ' total, ' + completed + ' completed, ' + overdue + ' overdue',
      tasks
        .slice(0, 20)
        .map(
          t =>
            '  - [' +
            (t.status || 'todo') +
            '] ' +
            (t.name || t.id) +
            (t.endDate ? ' (due ' + t.endDate + ')' : '') +
            (t.critical ? ' [CRITICAL]' : '')
        )
        .join('\n'),
      'Budget: $' +
        totalPlanned.toLocaleString() +
        ' planned, $' +
        totalActual.toLocaleString() +
        ' actual',
      budgetLines
        .slice(0, 10)
        .map(
          l =>
            '  - ' +
            (l.name || l.id) +
            ': $' +
            (+l.planned || 0).toLocaleString() +
            ' planned / $' +
            (+l.actual || 0).toLocaleString() +
            ' actual'
        )
        .join('\n'),
      'Risks: ' + risks.length + ' total, ' + highRisks + ' high',
      risks
        .slice(0, 10)
        .map(
          r =>
            '  - [' +
            (r.probability || '?') +
            '/' +
            (r.impact || '?') +
            '] ' +
            (r.description || r.id) +
            (r.status ? ' (' + r.status + ')' : '')
        )
        .join('\n'),
      'Issues: ' + issues.length,
      'Meetings: ' + meetings.length,
      'Weather delays: ' + weatherLog.filter(w => +w.delayDays > 0).length + ' days logged',
      '\nTo suggest changes to this project, describe what should change and the user will review it in the Cloud section.',
      'Do NOT fabricate data - use only what is shown above. If data is missing, say so.\n'
    ].join('\n');
  } catch (e) {
    return '';
  }
}

// Wave 4d: stronger model for paid tiers. Only the relevant provider gains a
// step-up, and only from a weaker model, so a free caller cannot request pro and
// a paid caller is never demoted. Returns the upgraded model id or null.
const TIER_STEP_UP = {
  'google-gemini': {
    // weaker -> stronger, in order. 2026-11-29: the Pro target was an alias
    // that no longer appears in Google's model list; the current Pro reasoning
    // model is the 3.1 preview. The BYO branch below degrades a 404 back to
    // the requested model, so a future retirement cannot hard-fail a paying
    // caller with their own key.
    'gemini-flash-lite-latest': 'gemini-flash-latest',
    'gemini-flash-latest': 'gemini-3.1-pro-preview',
    'gemini-2.0-flash-lite': 'gemini-2.0-flash',
    'gemini-2.0-flash': 'gemini-2.5-pro'
  }
};
async function resolveTierModel(request, env, provider, requested) {
  try {
    const ladder = TIER_STEP_UP[provider];
    if (!ladder) {
      return null;
    }
    // The requested model, if any, is already validated upstream; if it is itself
    // strong we leave it alone.
    if (requested && ladder[requested] === undefined && !isStrongGemini(requested)) {
      // not a known weak model and not already strong - respect caller intent
      return null;
    }
    const session = await readSession(request, env);
    if (!session || !session.sub) {
      return null;
    }
    const sub = await env.DB.prepare(
      'SELECT status, tier, current_period_end, cancel_at FROM cloud_subscriptions WHERE owner_sub = ?'
    )
      .bind(session.sub)
      .first();
    if (!subscriptionActive(sub)) {
      return null;
    }
    const tier = String(sub.tier || '').toLowerCase();
    if (tier !== 'company' && tier !== 'enterprise') {
      return null;
    }
    const base =
      requested && ladder[requested] !== undefined ? requested : AI_PROVIDERS[provider].model;
    return ladder[base] || base;
  } catch (e) {
    return null;
  }
}
function isStrongGemini(model) {
  return /pro|2\.5/.test(String(model || ''));
}

export async function handleAiChat(request, env) {
  const read = await readJsonBody(request, AI_BODY_LIMIT_BYTES);
  if (read.tooLarge) {
    return json({ ok: false, error: 'body too large' }, 413);
  }
  if (read.bad) {
    return json({ ok: false, error: 'bad request' }, 400);
  }
  const body = read.body;
  if (!body || typeof body !== 'object') {
    return json({ ok: false, error: 'bad request' }, 400);
  }
  const provider = String(body.provider || '').toLowerCase();
  if (!AI_PROVIDERS[provider]) {
    return json({ ok: false, error: 'unsupported provider' }, 400);
  }
  const reqModel =
    typeof body.model === 'string' && GEMINI_MODEL_RE.test(body.model) ? body.model : null;
  // Wave 4d (owner 2026-11-10): paid tiers get the stronger model. The client
  // MAY send a model, but the SERVER decides - a free caller cannot pin pro by
  // asking nicely, and a paid caller is never stuck on the lite rung. We only
  // ever step UP from a weaker model, never down, so an explicit strong request
  // is respected.
  const model =
    (await resolveTierModel(request, env, provider, reqModel)) ||
    reqModel ||
    AI_PROVIDERS[provider].model;
  const key =
    String(request.headers.get('X-User-Api-Key') || '').trim() ||
    (typeof body.apiKey === 'string' ? String(body.apiKey).trim() : '');
  if (!Array.isArray(body.messages) || !body.messages.length) {
    return json({ ok: false, error: 'bad request' }, 400);
  }

  // MCP: inject project context if mcpProjectId + mcpCode provided
  if (body.mcpProjectId && body.mcpCode) {
    const mcpCtx = await buildMcpContext(env, body.mcpProjectId, body.mcpCode);
    if (mcpCtx) {
      // Prepend MCP context to the system message
      const sysIdx = body.messages.findIndex(function (m) {
        return m && m.role === 'system';
      });
      if (sysIdx >= 0) {
        body.messages[sysIdx] = { role: 'system', content: body.messages[sysIdx].content + mcpCtx };
      } else {
        body.messages.unshift({
          role: 'system',
          content:
            "You are an AI assistant for a construction project management app called My MaNaGeR. You have access to the user's live project data below." +
            mcpCtx
        });
      }
    }
  }

  // FREE-POOL rung (owner 2026-10-08). Plan A1 order, and the order matters:
  //   user key (BYO) -> THIS POOL -> OpenRouter -> Workers AI -> capacity.
  // The pool is the free section's own engine, so it answers first. OpenRouter
  // is a second provider on its own free allowance (owner 2026-11-29), then
  // Workers AI is the no-key safety net, then the honest capacity message.
  // Signed-in only: the daily cap is per account and there is no account to
  // count against otherwise.
  if (!key) {
    const session = await readSession(request, env);
    // SIGN-IN GATE (owner 2026-10-09). The free section is signed-in only.
    // The daily cap is counted per account, and an anonymous caller has no
    // account to count against - which is exactly how an anonymous request
    // used to ride the Workers AI binding for free, uncapped and invisible.
    // A caller's OWN key (the BYO path below) is deliberately untouched:
    // that key belongs to them and costs this project nothing.
    if (!session || !session.sub) {
      return json(
        {
          ok: false,
          error:
            'Sign in to use the assistant. It is free, and your daily allowance is counted on your account.',
          tier: 'free-pool'
        },
        401
      );
    }
    // VERIFICATION GATE (W9, owner 2026-10-15). Signing in is NOT proving
    // you own the address: handleAuthRegister issues the session immediately
    // and only afterwards emails a confirmation link, so an account that has
    // never opened that link is already "signed in". This rung hands out the
    // operator's own Gemini keys with a per-account daily allowance on top,
    // and the allowance is keyed by account - so N unregistered-then-ignored
    // addresses were worth N times the free allowance, at no cost to whoever
    // registered them, and the confirmation email never had to be opened.
    //
    // Deliberately the SAME shape and the SAME conditions as the gate
    // handleCloudCreate has used since 2026-08-17: only `email:` sessions,
    // only when email is actually configured (otherwise no confirmation link
    // could ever be sent and every account would be permanently barred), and
    // Google sessions are exempt because Google already proved the address.
    // A caller's OWN key below stays untouched, as it always has been.
    if (authEmailConfigured(env) && String(session.sub).indexOf('email:') === 0) {
      const vrow = await env.DB.prepare('SELECT email_verified FROM auth_users WHERE email = ?')
        .bind(String(session.sub).slice('email:'.length))
        .first();
      if (!(vrow && Number(vrow.email_verified) === 1)) {
        return json(
          {
            ok: false,
            verifyRequired: true,
            error:
              'Confirm your email address to use the assistant. Open the link we emailed you, then ask again.',
            tier: 'free-pool'
          },
          403
        );
      }
    }
    // One subscription read feeds both answers: is this account paying (no
    // daily cap) and which model may its tier use on this pool rung. A D1
    // fault fails closed: treated as free, so a broken read cannot upgrade
    // anyone or drain the pool.
    let subRow = null;
    try {
      if (env && env.DB) {
        subRow = await env.DB.prepare(
          'SELECT status, tier, current_period_end, cancel_at FROM cloud_subscriptions WHERE owner_sub = ?'
        )
          .bind(session.sub)
          .first();
      }
    } catch (e) {
      subRow = null;
    }
    const paid = subscriptionActive(subRow);
    const poolLadder = paidPoolLadder(subRow);
    // SEC-03 (audit 2026-11-01): a per-ACCOUNT burst limit on the free pool.
    // The route-level `ai` bucket counts the network identity, so an account
    // can dodge it by rotating egress, and several accounts on one office NAT
    // share it. This one counts the account itself - 20 model calls a minute,
    // well past human pace, and it never applies to a caller's own key.
    const burst = await cloudRateAccountCheck(session.sub, 'aiAccount', env);
    if (burst.limited) {
      return json(
        {
          ok: false,
          error: 'That is a lot of questions at once - give it a minute and ask again.',
          tier: 'free-pool',
          retryAfter: burst.retryAfter
        },
        429
      );
    }
    const used = paid ? 0 : await freeQuotaUsed(env, session.sub);
    if (!paid && used >= FREE_DAILY_MESSAGE_CAP) {
      // The allowance is never advertised up front - only this reached-limit
      // line, which says what happens next rather than naming a number.
      return json(
        {
          ok: false,
          error:
            'You have reached your daily limit for free AI messages. It refreshes 24 hours after your first message, or connect your own AI key in the AI window (Settings, AI Engine) for unlimited questions.',
          tier: 'free-pool',
          remaining: 0
        },
        FREE_QUOTA_STATUS
      );
    }
    const pool = freePoolKeys(env);
    if (pool.length) {
      const poolOut = await poolAttempt(pool, body.messages, poolLadder, POOL_BUDGET_MS);
      if (poolOut) {
        if (!paid) {
          await freeQuotaBump(env, session.sub, used);
        }
        return json({
          ok: true,
          text: poolOut.text,
          model: poolOut.model,
          source: 'free-pool',
          remaining: paid ? null : Math.max(0, FREE_DAILY_MESSAGE_CAP - used - 1)
        });
      }
    }

    // OPENROUTER (owner 2026-11-29): a second free engine on its own quota,
    // between the Google pool and Workers AI. A paid account that exhausts
    // the owner's throttled pool keys now reaches a real model here instead
    // of the capacity line. It spends the same daily allowance as every
    // other no-key rung, so free users cannot dodge their cap by routing.
    const openRouterOut = await openRouterAttempt(env, body.messages);
    if (openRouterOut) {
      if (!paid) {
        await freeQuotaBump(env, session.sub, used);
      }
      return json({
        ok: true,
        text: openRouterOut.text,
        model: openRouterOut.model,
        source: 'openrouter',
        remaining: paid ? null : Math.max(0, FREE_DAILY_MESSAGE_CAP - used - 1)
      });
    }

    // WORKERS-AI SAFETY NET (Rank 2): the edge binding answers when the pool
    // cannot - no key secrets configured, or every key throttled or revoked.
    // It is the SAME free engine family, so it spends the same daily
    // allowance; without that, "a few messages a day" would quietly become
    // far more whenever the pool was unavailable.
    if (env && env.AI) {
      try {
        const aiModel = '@cf/meta/llama-3.1-8b-instruct';
        // The edge binding is fast, but it is still a network call inside the
        // same client window - bound it so a stalled binding cannot hold the
        // request past the browser's own timeout (2026-11-29).
        const aiResult = await Promise.race([
          // .catch keeps a late rejection from becoming an unhandled one when
          // the timeout wins the race.
          env.AI.run(aiModel, {
            messages: body.messages.map(function (m) {
              return { role: m.role || 'user', content: m.content || '' };
            })
          }).catch(function () {
            return null;
          }),
          new Promise(function (resolve) {
            setTimeout(function () {
              resolve(null);
            }, WORKERS_AI_TIMEOUT_MS);
          })
        ]);
        const aiText = aiResult && aiResult.response;
        if (aiText) {
          if (!paid) {
            await freeQuotaBump(env, session.sub, used);
          }
          return json({
            ok: true,
            text: String(aiText),
            model: aiModel,
            source: 'workers-ai',
            remaining: paid ? null : Math.max(0, FREE_DAILY_MESSAGE_CAP - used - 1)
          });
        }
      } catch (e) {
        // Workers AI failed - fall through to the capacity message.
      }
    }

    // OWNER 2026-09-16: the Workers-AI no-key path used to fall through to
    // 'missing api key' when the free binding was exhausted or errored - a
    // flat-out wrong message that sent owners hunting for a key they never
    // needed. Say what actually happened.
    //
    // 2026-11-29: a PAYING account is never told it is on the free AI and is
    // never pushed to connect a key - it pays for this engine. Same status,
    // honest copy.
    return json(
      {
        ok: false,
        error: paid
          ? 'The assistant is at capacity right now - give it a minute and ask again.'
          : 'The built-in free AI is at capacity right now - try again in a few minutes, or connect your own AI key in the AI window (Settings, AI Engine).',
        tier: 'workers-ai'
      },
      503
    );
  }

  // A stepped-up model is a PREFERENCE, never a contract. If the provider no
  // longer serves that id (404), retry ONCE at the model the caller asked for
  // instead of hard-failing a paying account - the same retirement that used
  // to kill the pool rung must not kill a BYO key (2026-11-29).
  const baseModel = reqModel || AI_PROVIDERS[provider].model;
  const attempts = model === baseModel ? [model] : [model, baseModel];
  let upstream = null;
  let servedModel = model;
  for (let a = 0; a < attempts.length; a++) {
    const attemptModel = attempts[a];
    const ctrl = new AbortController();
    const timer = setTimeout(function () {
      ctrl.abort();
    }, AI_TIMEOUT_MS);
    try {
      const isGemini = provider === 'google-gemini';
      const isAnthropic = provider === 'anthropic';
      upstream = await fetch(isGemini ? geminiUrl(attemptModel) : AI_PROVIDERS[provider].url, {
        method: 'POST',
        headers: isGemini
          ? { 'Content-Type': 'application/json', 'x-goog-api-key': key }
          : isAnthropic
            ? {
                'Content-Type': 'application/json',
                'x-api-key': key,
                'anthropic-version': '2023-06-01'
              }
            : { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        body: JSON.stringify(
          isGemini
            ? aiGeminiPayload(body.messages)
            : isAnthropic
              ? aiAnthropicPayload(attemptModel, body.messages)
              : { model: attemptModel, messages: body.messages }
        ),
        signal: ctrl.signal
      });
    } catch (e) {
      clearTimeout(timer);
      return json({ ok: false, error: 'upstream unreachable or timed out' }, 502);
    }
    clearTimeout(timer);
    servedModel = attemptModel;
    if (upstream.ok || upstream.status !== 404 || a === attempts.length - 1) {
      break;
    }
  }
  if (!upstream.ok) {
    // Provider auth failures surface as 401 so the client clears its session
    // key (STEP-4). The key itself is never echoed anywhere.
    if (upstream.status === 401 || upstream.status === 403) {
      return json({ ok: false, error: 'provider rejected the key' }, 401);
    }
    // GEMINI-MODEL-FALLBACK-LADDER (DIR-3): capacity rejections (429 rate
    // limit / 503 overload) pass through with their own status so the client's
    // model ladder can detect them and retry the NEXT model through this same
    // relay. Everything else collapses to a generic 502.
    if (upstream.status === 429 || upstream.status === 503) {
      return json(
        { ok: false, error: 'provider rate limited (HTTP ' + upstream.status + ')' },
        upstream.status
      );
    }
    return json({ ok: false, error: 'provider error ' + upstream.status }, 502);
  }
  let data;
  try {
    data = await upstream.json();
  } catch (e) {
    return json({ ok: false, error: 'bad provider response' }, 502);
  }
  const text = aiExtractText(provider, data);
  if (!text) {
    return json({ ok: false, error: 'empty provider response' }, 502);
  }
  // Echo the model that actually answered so the client can report it (DIR-4).
  return json({ ok: true, text: String(text), model: servedModel });
}
