# My MaNaGeR | Phase 0 design audit

**Decision: proceed to an isolated theme prototype. Hold the production rollout.**
The first implementation decision concerns existing users. A saved Obsidian preference
already means a dark workspace. Reusing that key for the proposed dual-mode default
could silently turn a returning user's workspace light.

Reviewed [main at 784b8de](https://github.com/garfiel-pixel/My-Manager/tree/784b8de149fcd6ab0d9d4f7431f381900c606e87)
against the [design package at d690ef2](https://github.com/garfiel-pixel/My-Manager/tree/d690ef2/docs/design-audit)
and [owner decisions in PR 113](https://github.com/garfiel-pixel/My-Manager/pull/113).
This is a local build of the application with demo data. No live account, deployment,
private project, model call or cloud write was used.

## Findings in priority order

### 1. Protect saved preferences before introducing D1

[Skin logic](../../js/mmgr-skin.js#L22) reads mmgr_skin on the device.
The eight named skins include five fixed light variants (Vellum, Bento, Permit,
Pegboard, Editorial) and three fixed dark variants (Obsidian, Departure, Guild).
The default clears the skin key. [Mode logic](../../js/mmgr-theme.js#L9)
also recognises light, dark, system, cyan and magenta.

I loaded the launcher in Chromium with mmgr_theme set to light. Obsidian set
body.dark-mode to true. Vellum and the empty skin left it false. The stored mode
remained light in all three cases. A skin rename alone cannot deliver D1.

**Proposed migration, pending implementation review.** Give D1 a distinct internal ID.
Keep old IDs readable and preserve existing appearance until a user opts in.
An absent skin can mean a fresh visit or an earlier reset. Test both cases and document
the fallback. Distinguish following the owner default from explicitly selecting D1.
Keep mode independent for D1 through D4. Device storage alone cannot change the
default for every user. Confirm the owner setting and offline fallback separately.
Do not promise cross-device sync. Keep public branding independent from user skins.

### 2. Correct three assumptions before estimating work

| Specification proposal | Evidence on main | Action |
| --- | --- | --- |
| Change the public count to 16 | [Marketing registry](../../js/marketing.js#L1107) counts 15 entries flagged as panels. [Verification](../../tools/verify-feature-registry.cjs#L117) requires 15. | Preserve 15 until registry membership changes. The 24 project navigation actions measure a different thing. |
| Add baseline storage and an overlay | [Renderer](../../js/mmgr-render.js#L3339) reads baseline dates and draws grey bars at line 3470. [Claim comparison](../../js/mmgr-claim.js#L42) uses baseline dates too. | Test visibility, saved dates, scrolling and exports before changing the data model. |
| Add project context from scratch | [AI helper](../../js/mmgr-ai.js#L520) builds context. Lines 735 and 1268 cover manual attachment and a relay path. | Map which routes include evidence. Show sources, proposed effects and explicit approval. Context coverage across all routes remains unverified. |

### 3. Fix scheduling readability and keyboard access

Using the [bank renovation fixture](../../tools/fixtures/gantt-bank.json), axe reported
serious contrast failures including total-float badges and one scrollable region
without keyboard focus (#gantt-chart) at every tested width. Inspect
[badge styling](../../css/src/30-panels.css#L1658), [rendered states](../../js/mmgr-render.js#L3509)
and the [chart container](../../project.html#L800). Test normal, critical and consumed float
against actual row backgrounds. Provide visible focus and keyboard scrolling.
Separate critical path from overdue status with text and shape. At phone width the
first view prioritises task names and leaves little timeline visible. Test reaching
the same date and task by touch, keyboard and assistive technology.

## Product and component inventory

The [project navigation](../../project.html#L370) contains 24 showSec actions.
Availability depends on mode, packs and permissions. This inventory records entry
points and source evidence. It does not certify every underlying workflow.

| Surface | Existing capability | Design treatment |
| --- | --- | --- |
| Public site | Photography, globe, audience sections, feature registry, calculator and AI entry points, field guide, offline and J$ copy | Show real project work early. Retain local pricing and account limits. |
| Launcher and access | Demo and local projects, cloud projects, recovery, backup, appearance picker and unlock flow | Keep project selection distinct from project health. Preserve sign-in and unlock states. |
| Project setup | Dashboard, Definitions, Charter | Put today's decision, owner and due time ahead of secondary indicators. |
| Planning | WBS, Gantt, Planning, Kanban, Intake, Agenda | Preserve one task identity across views. Test dependency edits and export parity. |
| Commercial | Resources, Budget, Procurement and separate build cost calculator with Rate Book | Keep J$ units, approvals and calculations consistent through every skin. |
| Governance | Stakeholders, RACI, Comms Log, Documents, Changes, Decision Log, Risk / Issues, Closure | Keep ownership, filters and record history reachable. |
| Field and quality | Meetings, Photos, Claim Pack, DMAIC | Retain pack visibility, offline states and restricted actions. |
| Assistant and integrations | AI window, mailbox, context helpers, MCP proposals and review | Preserve explicit acceptance and distinguish pending, failed and completed work. |
| Account and operations | Sign-in, team acceptance, admin, operator and errors pages | Exercise separately with authorised roles before release. No privileged session tested. |

## Visual architecture and owner constraints

Start from [tokens](../../css/src/10-tokens.css), shell (20), panels (30), workspace (35),
AI (40), calculator (50), dashboard (60), launcher (82), themes (84) and the
[existing Obsidian rules](../../css/src/86-theme-obsidian.css). Trace source through
the CSS build and bundle manifest. Keep primitive colours, semantic roles and
component states separate. Do not paste prototype hex values into component rules.

- The [continuation directive](../../CONTINUATION-DIRECTIVE.md#L94) retains gold,
  functional glass and reduced motion/transparency. Use restrained gold in D1.
  Keep Blue/Titanium and Carbon treatments personal. Preserve labelled status cues.
- The [hero](../../index.html#L129) records owner-specific wording and emphasis.
  The proposed removal of the globe, seams and tracker changes existing QA contracts.
  Present a rendered alternative and equivalent navigation tests before retiring any gate.
- Keep the [MCP approval contract](../../MCP-AGENT-FIRST-DIRECTIVE.md) and offline
  data model intact. The redesign does not authorise new write paths.

## Visual evidence and accessibility

Built with node build.js and served via node serve.cjs. Used Chromium at 1440, 768
and 390 CSS pixels wide by 900 high, reduced motion, default light appearance and
service workers blocked. Captured six first-viewport states at each width. The
companion HTML report embeds the images. Counts below are failing nodes per rule
from axe-core 4.14.1 with wcag2a, wcag2aa and wcag21aa tags.

| Surface | 1440 | 768 | 390 |
| --- | --- | --- | --- |
| Landing, launcher, calculator and demo dashboard | 0 each | 0 each | 0 each |
| Gantt contrast / scroll focus | 14 / 1 | 14 / 1 | 13 / 1 |
| AI sign-in notice over Gantt, contrast / scroll focus | 15 / 1 | 15 / 1 | 14 / 1 |

The last row includes the underlying chart. Do not add it to the Gantt count.
The [assistant requires sign-in](../../js/mmgr-ai.js#L337). These captures cover
the signed-out response only. No document-level horizontal overflow was measured.
Zero automated findings do not establish WCAG conformance. Manual keyboard,
screen reader, zoom, touch, offline recovery and full dark-mode coverage remain open.

### Reproduction and QA

1. Build locally with a writable npm cache. Start the project server. Use clean
   browser contexts at the sizes above for index.html, app.html and calculator.html.
2. Follow the [demo setup](../../tools/qa-gantt-cascade.cjs#L152) on project.html?id=demo-project.
   Capture the dashboard before seeding. Set tasks to the bank fixture, window to all,
   group by phase, render and select Gantt. Trigger the project Ask action signed out.
3. Repeat the axe scan and compare captures one state at a time. Recheck all themes
   before release. These checks are a subset of repository CI.

Passed locally: dashboard spec (105), feature registry (10), navigation anchors (2),
Gantt view verification, CSS integrity and CSP hash checks (25 inline hashes).
The access gate matrix failed locally. A diagnostic rerun logged browser metadata
extension errors. The initial launcher light CSS case also flagged viewport and
contrast. Only console errors repeated across the ten rerun cases. Reproduce in clean CI before attributing these results to application code.
The local gate report was excluded from the change.

## Research and wireframe review

The specification describes ten categories of twenty investigations and ends by
requesting completion of the evidence register. It contains no explicit HTTP(S)
source URLs. The shared conversation supplied 80 image placements with 71 distinct
source URLs. These establish visual references. They cannot verify 200 completed
studies. Keep that claim unverified until each entry has a source, capture,
observation, limitation, product application and adopt/adapt/reject decision.

| Reference | Apply to My MaNaGeR | Avoid |
| --- | --- | --- |
| Linear and Stripe | One legible product preview with a real J$ decision | Placeholder screenshots and repeated generic claims |
| Procore | Open items by owner and deadline | Four equal metrics ahead of urgent work |
| TaskFord and Primavera | Aligned dates, task hierarchy and visible relationships | Hardcoded bars disconnected from the calendar |
| Claude and Cursor | Review project evidence beside proposed changes | Simulated success or approval without validation |

Reject the current sample narrative until one fixture drives all views. The dashboard
calls the permit task 12, the schedule calls it 3, and the assistant reverses the
survey dependency. The chart starts 20 September while the details start 1 September.
An RFI due tomorrow cannot simultaneously be overdue under the same clock.
Show cost tolerance alongside CPI and distinguish SPI from a finish forecast.

## Review order

1. Reproduce the gate findings, then test legacy preference migration in isolation.
2. Compare Obsidian with the same project in Black Gold, Titanium and Carbon.
   Test all eight skin/mode combinations, reset and owner changes.
3. Review an integrated shell, dashboard, schedule, budget and assistant using one
   fixture at all three widths. Keep mobile navigation available.
4. Review the public landing page independently. Run the existing landing, dashboard,
   theme, AI, scheduling, accessibility and offline gates before requesting release.

Use separate implementation PRs. No merge or deployment without owner approval.
