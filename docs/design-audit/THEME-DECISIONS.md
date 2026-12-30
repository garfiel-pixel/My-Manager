# My MaNaGeR appearance decisions

**Owner decision: Precision Monochrome (D), with D1 Obsidian as the platform default.**
This records the approved direction for the redesign. Implementation is tracked in PR #120.

## Identity and skins

The owner chose the contrast and restrained gold of the original D study.
Keep one recognisable construction workspace with four colour treatments.

| ID | Name | Role | Visual direction |
| --- | --- | --- | --- |
| D1 | Obsidian | Official brand and initial default | Near-black navigation, crisp white surfaces, restrained gold |
| D2 | Black Gold | Optional personal skin | Warm charcoal with stronger gold emphasis |
| D3 | Titanium | Optional personal skin | Steel greys and engineering blue |
| D4 | Carbon | Optional personal skin | Deep charcoal with emerald accents |

The public landing page uses Obsidian regardless of personal workspace settings.
Preserve Jamaican construction language, J$ amounts and local project context.
Use original project imagery and real workflows in design reviews.

## How preferences work

- New users and anyone without an explicit preference follow the platform default.
- In **Settings > Appearance**, users can preview a skin, save their own choice
  across sessions or reset to the platform default. Previewing alone saves nothing.
- Only the owner can change the platform default. A change applies to users
  following the default and preserves explicit personal selections.
- Keep light and dark modes available for every skin. Treat mode and skin as
  separate choices. Changing skin leaves the selected mode intact.

For example, if the owner later selects Titanium, a new user sees Titanium.
Someone who explicitly selected Carbon keeps Carbon. Resetting that preference
makes them follow Titanium and any later platform default.

## Checks for the implementation PR

1. Compare the dashboard, schedule, project AI and budget using the same project
   in all four skins and both modes at desktop, tablet and phone widths.
2. Keep typography, layout, navigation, controls and functionality consistent.
   Check readable text, keyboard focus and chart contrast. Use labels or symbols
   alongside colour for overdue, critical, completed and pending states.
3. Verify preview, save, reload, reset and owner changes with separate users.
   Check offline use and preserve existing preferences during migration.
4. Preserve calculations, permissions, project data and MCP approval flows.
   Reconcile proposed colour values with existing tokens and QA before shipping.

This decision supersedes conflicting palette suggestions in the
[preliminary Phase 0 specification](https://github.com/garfiel-pixel/My-Manager/blob/d690ef2e9577a0d5138f598fdab6a0963acad750/docs/design-audit/design-spec.html).
The wireframes, sample data and exact colour values remain provisional.
Use a separate feature branch and PR for implementation. Merge and deployment
require explicit owner approval.

## Landing and dashboard review · PR #120

The owner's AI Studio reference establishes a matte finish. Use opaque charcoal
cards, bright headings and cool grey supporting text. Remove glossy rims, haze,
reflections and tinted gradients from content cards. Keep the brand mark, gold
hero action and navigation underline. The sticky top rail alone uses glass on
hover, keyboard focus or scroll. Get Started uses the same gold as the hero, with a small magnetic pull for mouse users. Animated survey points frame the dashboard, workspace tour, feature cards, Who we are through Why My MaNaGeR, and footer only. Stop before Master every panel and leave Quick answers clear. Leave the roles and photo bands clear. Keep the four feature slots and rotate one card every five seconds in motion previews. Reduced motion keeps them still. Settings keeps its shell, with roomier controls and separate cloud creation, opening and recovery steps.

Lead with the real dashboard. Keep the five-view tour manual, with a single
white selection pill, centered arrows and swipe support. Use compact text for
roles. Preserve the desktop reading width and omit the side dots.

In the project dashboard, retain each skin's palette, local preferences and
role checks. Let phase names wrap, show progress and counts together, and keep
navigation to the matching work item. Test light and dark appearances, keyboard
focus and narrow screens. Refresh the desktop and phone captures when the
dashboard changes. The next product views in sequence are Gantt and Kanban.

## Gantt and Kanban follow-up

Keep activity names visible beside the timeline at all widths. Both header
cells occupy the same height and both panes scroll by the same distance.
Selecting an activity reveals its full name, dates and available float. Today
centres the current date within the scroll limits when it falls in the window.
The separate schedule builder remains authoritative for dates and links.

Keep board columns in a single horizontal sequence on narrow screens. Offer
direct column navigation, show the parent work package and distinguish a
planned end from an actual completion date. Retain the work-in-progress limits,
status filters, quick add and optional lead-time column. On narrow screens,
Tools exposes the existing controls on both views.

## Settings, work breakdown and risk review

Build the Settings index from the control headings so that Connect & Sync
opens the actual Drive and Cloud backup tabs. Your Data remains separate.
The index navigates existing controls and grants no new permissions.
Keep methodology and status in Project, with the existing Charter and
manager checks and methodology lock.

Keep register headings visible during vertical scrolling and retain full
task and risk names when space is limited. On phones use the same Tools
disclosure as the schedule. Keep the compact WBS view available. Give each
matrix cell a keyboard action with a count, both axes and filter state.

## Budget and assistant review

Keep all five budget figures on screen at the width of the panel. Let the
cards reflow as space permits. The envelope input and summaries use the same
project currency. Calculations, bill import and spend data are unchanged.

The assistant opens on the current project name. Each starter describes the
work the corresponding preset requests. It loads an editable prompt and waits
for Send. Keep all four pill starters, preset chips, view-only notice, entitlement
checks, connection settings and existing review requirements. The public tour
must continue to show the actual view-only demo.

## Calculator

Use the missing model-rate notice and empty result to offer direct links to
labour and exchange rate inputs. Do not infer a conversion or replace local
rates. Keep Calculate as the only dark-mode gold pulse under the existing
calculator QA contract. Add to bill is a secondary action. Allow the title
to wrap on phones and keep field labels and hints readable.
The sticky calculator header uses an opaque matte surface and a fine outline
in every skin. Keep the launcher geometry without the blur or inset highlight.

## Interior redesign backlog

Keep the approved launcher and project shell. Follow each entry point into its
nested screens and capture the current state before changing it. Work in order.

1. [ ] Follow Settings from both the /app sidebar and menu into /admin. Review
   setup, unlock, recovery, project preferences and the dialogs opened within
   each. Use the active skin, consistent headings, readable hints, grouped
   inputs and clear actions. Preserve the distinction between recovering
   panel access and restoring a project.
   Progress: Added a direct return to Projects on setup and unlock. Verified
   menu and desktop keyboard entry, setup, lock, recovery navigation and
   the Add Project dialog. Grouped storage and access controls, moved generated
   links into an expandable section and added inline validation. Renames keep
   existing links and duplicate names receive separate generated paths.
   Checked project form layout in all four skins and both modes. Updated
   password change with field errors and visibility controls that reset on
   close. Checked unlock, code entry and lost-code disclosure across all four skins
   in light and dark at 320, 390, 768 and 1440 pixels. Enlarged recovery
   controls and corrected the reset button contrast.
2. [x] Redesign the existing role-based access UI on /app. Start with the
   Invitations and collaborators bell, then Shared with me, its project cards,
   role labels, invitation states and the handoff into an authorized project.
   Keep current project visibility and permissions unchanged. Check that the
   corresponding project opens with the existing allowed actions.
3. [ ] Walk remaining launcher and project surfaces including project card
   menus, shared and cloud lists, import, restore, sharing, assistant settings
   and confirmation dialogs. Record any legacy treatments by route and state.
   Progress: /app cloud menus now support arrow keys and Escape. /admin
   separates project links from codes and previews listing imports before
   saving. Drive restore explains which data changes and attempts rollback
   on failed writes. Team sharing now shows the current role and selected
   client sections inside the editor. Revoking membership or cancelling an
   invitation requires confirmation. Assistant provider setup and project
   context now have readable labels and larger controls. Deleting one or all
   conversations requires explicit confirmation. Escape preserves the chat.
   Cloud project deletion now focuses Cancel, explains shared access and the
   five-day recovery window, and returns focus to the project menu on Escape.
4. [ ] Check calculator preferences, rate editors, saved estimates and bill
   dialogs against the same standard. Keep local currency, calculation logic
   and offline behaviour intact.
   Progress: Rate sheet, exchange rate and billing fields retain visible labels
   after entry. Saved estimate tabs and bill project selection have larger
   targets. Checked page width at 320, 390, 768 and 1440 pixels.
   Location defaults, saved sheets and both book selectors have persistent
   labels. Bill and history clears, estimate deletion and sheet deletion
   default to Cancel and check for changed records before removal.

For each item, review empty, populated, loading, denied and error states where
applicable. Check every skin, keyboard navigation, readable contrast and phone
through desktop layouts. Attach before and after captures and run the relevant
permission, accessibility and workflow checks plus CI before closing the item.

## Regional landing and README delivery

- [x] Default to the international landing page and neutral Riverside project.
  Only a confirmed JM country hint from the Worker switches to Jamaican wording
  and J$ examples. Keep the page international on missing, failed, unknown or
  timed-out detection. No selector, saved region, language guess or project
  currency change. Keep the region response uncached.
- [x] Replace the README artwork with Obsidian product captures including the
  dashboard, work breakdown, Gantt, Kanban, budget, change review, backup and
  assistant. The old illustration generator no longer supplies README images.

## Working agreement for overnight sessions

When the owner says they are going to bed, finish the active task, record its
checks and continue immediately to the next authorized backlog item in order
while the session is running. Keep working through independent items if one
is blocked. Record the blocker and resume point. Keep using a feature branch
and PR, run CI for major changes and preserve approval requirements for merge
and deployment.

## Assistant follow-ups

- [x] Improve conversation on the existing local assistant. Retain the current
  model, provider selection and key handling. Resolve short replies against
  the last question in the current project. For example, after offering to
  show Agenda, treat “yes” as accepting that offer. Give useful next steps
  grounded in accessible project records, ask when a request is ambiguous
  and distinguish suggestions from completed actions. Test offline use,
  role restrictions, switching projects and declining an offer. Preserve
  confirmation and review requirements for changes. Defer backend keys.


## Production UI standard from PR 120

Use the shipped interface on current main as the visual reference for fixes.
Phase 0 mockups and pre-redesign screenshots are historical references.
Preserve the following when adding screens or correcting regressions.

- Use the existing skin tokens and shared components. Use solid matte cards,
  quiet outlines, readable secondary text and a clear heading hierarchy.
  Keep blur off content cards and the calculator header. Preserve the
  intentional landing rail treatment described above.
- Keep ordinary workspace actions neutral. Reserve red for destructive
  actions and errors. Pair status colour with text. Keep gold for the brand
  and established primary actions. Respect reduced motion.
- Keep persistent labels, visible keyboard focus and generous touch targets.
  Default destructive dialogs to Cancel and return focus predictably.
  Check empty, populated, loading, error and restricted states.
- Verify light and dark modes, all four skins, phone and desktop layouts.
  Compare against the current product before and after. Retain accessibility,
  calculation, permission, offline and integration tests.

The owner deferred live invitation, Drive and two-device checks until after
deployment. Follow [the release checklist](POST-RELEASE.md). This approval
covers PR 120 only.
