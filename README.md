# My MaNaGeR

[![My MaNaGeR in Obsidian with the Kingston Bank Renovation dashboard](images/readme/obsidian-home.png)](https://mymanagerworkspace.com)

Plan construction work, track costs and coordinate a project team in your
browser. You can start on one device without an account. Sign in for cloud
projects, shared workspaces and the full assistant.

[Open the app](https://mymanagerworkspace.com/app) · [Field guide](https://mymanagerworkspace.com/mymanager-field-guide) · [Terms](https://mymanagerworkspace.com/terms) · [Privacy](https://mymanagerworkspace.com/privacy) · [Refunds](https://mymanagerworkspace.com/refund)

## Follow a project

These Obsidian screenshots use sample data for Kingston Bank Renovation.
The dashboard shows progress, work due soon and the next priorities.

![Project dashboard with 26 of 40 tasks complete](images/readme/workspace-dash.webp)

### Work breakdown

Organize tasks into numbered work packages and assign each trade. Parent
dates span the work beneath them, including tasks that run in parallel.

![Numbered work packages and task dates](images/readme/workspace-wbs.webp)

### Schedule and board

Use the Gantt chart to review dependencies and dates, then switch to Kanban
to see which tasks are waiting, underway or complete.

![Gantt schedule for the renovation](images/readme/workspace-gantt.webp)

![The same work organized by status](images/readme/workspace-kan.webp)

### Project costs

Check planned costs, spending and the remaining budget. This example uses
Jamaican dollars. The website’s regional example leaves your saved
project currency unchanged.

![Project budget in Jamaican dollars](images/readme/obsidian-budget.png)

### Review proposed edits

Connect a client through the scoped Model Context Protocol (MCP) server.
Review proposed changes in Settings before accepting them.

![Settings open to MCP change review](images/readme/obsidian-review.png)

### Offline and cloud

Keep a project on this device or create a cloud project for automatic sync.
Google Drive backup creates a separate copy. Open Settings → Controls →
Connect & Sync to choose the workflow you need.

![Cloud project setup, opening by code and recovery](images/readme/obsidian-backup.png)

### Project assistant

Ask “What should I focus on today?” for a local summary of dated work you
can access. The assistant can follow up on an offer to review the Agenda or
point you to meeting notes. Connected requests require a network connection.
The assistant is unavailable in view-only projects.

![Assistant with project-specific starting prompts](images/readme/obsidian-assistant.png)

## Stack

- Static front end (HTML/CSS/JS) served from Cloudflare Workers static assets.
- `worker.js` - security headers (CSP with per-script SHA-256 hashes),
  sign-in sessions via Google, Microsoft or email and password (HttpOnly HMAC
  cookie), BYO-AI-key relay (`/api/ai/chat`), and the D1 + R2 cloud sync API
  (`/api/cloud/*`).
- D1 database (`DB` binding) and R2 bucket (`R2` binding).
- PWA: `sw.js` service worker + `manifest.webmanifest`, offline-first.

## Local development

```bash
npm install
node build.js          # build all bundles (app, launcher, admin, marketing, CSS)
node serve.cjs         # serve on http://127.0.0.1:8765
```

Use `MMGR_SERVE_PORT=8767 node serve.cjs` to run on a different port.

## Verification

```bash
npm run verify         # CSP hashes, service worker, CSS integrity, eslint, prettier, ...
```

`npm run verify` is the gate that must pass before deploy. The only known
local-only failure on Windows is the prettier check on `manifest.webmanifest`
(CRLF); CI checks out LF and passes.

## Deploy

Follow the staging recipe in `wrangler.jsonc` (never deploy from the repo
root; wrangler uploads everything and does not honor `.gitignore`):

```bash
node build.js
STAGE="$HOME/mmgr-deploy"
rm -rf "$STAGE" && mkdir -p "$STAGE"
tar --exclude='.git' --exclude='.wrangler' --exclude='node_modules' \
  --exclude='.agents' --exclude='_archive' --exclude='tmp' -cf - . | tar -xf - -C "$STAGE"
cd "$STAGE" && npx wrangler deploy
```

## Community

- **Contributing:** `CONTRIBUTING.md` (read `AGENTS.md` first)
- **Code of Conduct:** `CODE_OF_CONDUCT.md`
- **Security policy:** `SECURITY.md` (report vulnerabilities privately)
- **Bug reports, feature requests and questions:** use the issue templates in
  `.github/ISSUE_TEMPLATE/`

The source is published for transparency and review. It is not licensed for
reuse, and the project is maintained by its owner.

## License

Proprietary. See `LICENSE`. The source is published for transparency and review
only; no license to use, copy, modify or distribute is granted.
