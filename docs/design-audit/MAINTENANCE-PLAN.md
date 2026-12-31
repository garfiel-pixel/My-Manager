# Where tools and task discussions belong

Planning only. Keep the estimate, project data and public calculators independent. Use the [50-tool catalogue](FIELD-TOOLS.md) for formulas, sources and scope. These are proposed homes, not 50 new buttons.

## One home per job

| Primary home | Catalogue numbers | How someone gets there |
|---|---|---|
| Free Tools | 1–10 layout, grades and conversion, 11–14 areas, 30 stair geometry | Keep Tools → Free Tools under Build Cost Calculator. Start with search, recent items and a small set of field favourites. No account or project required. |
| Build Cost Calculator | 15–24 material quantities and allowances, 25–29 finishes, 41–44 price, margin and retention | Offer Calculate quantity beside the relevant estimate line. Show inputs for that trade only. Show units and waste separately, then require Apply before changing a line. |
| Project | 31–34 dates, 35–40 production and reliability, 45–50 earned value | Use dates from WBS, production from task details and costs from Budget. Put explanations beside existing metrics. Show missing inputs and the data date. Never infer a baseline. |

Keep the ten current shortcuts (1, 2, 3, 5, 11, 16, 22, 24, 36, 41) available. A shortcut can open the same calculation in blank mode. The floating calculator already covers conversions, area, markup, trades and earned value. Keep arithmetic immediately visible. Add contextual links only where they save retyping.

[Calculated Industries](https://www.calculated.com/) separates specialist trade tools. [Concrete Calculator](https://www.calculator.net/concrete-calculator.html) groups quantities by shape. [Omni](https://www.omnicalculator.com/construction) illustrates a searchable catalogue for a larger collection. Use shape selection for a slab versus column, not separate navigation items.

**Pilot** — A 6 × 4 m slab at 150 mm gives 3.6 m³. Adding 5% once gives 3.78 m³. Reuse one pure function from Free Tools and the estimator. Keep private rates out of public links. Check zero run, mixed units, rounding at purchase, holidays, missing earned value denominators and view-only access. Load optional code on demand ([MDN](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Operators/import)) with offline assets versioned in the service worker. Ship only if the existing calculator stays usable offline without extra startup requests.

## WBS discussions

A manager asks “When can we start?” on a specific activity. A team member replies with a dependency. Neither action changes the schedule. Keep a permanent, small Comments action in task details even at zero. Show a count in the grid only when useful. Avoid another wide column.

The current renderer in js/mmgr-render.js exposes a badge only with existing comments. js/mmgr-tasks.js stores task.comments with display names, timestamps and parsed mentions. A fallback Admin label cannot prove identity. [Jira](https://support.atlassian.com/jira-software-cloud/docs/watch-share-and-comment-on-an-issue/) distinguishes comments, mentions and watching. [Planner task details](https://learn.microsoft.com/en-us/graph/api/resources/plannertaskdetails?view=graph-rest-1.0) separates descriptive content and checklists. Keep notes and discussion distinct.

1. Audit who receives existing comments in shared state, exports, backups and AI context. Preserve legacy authors as unverified labels. Never silently publish local notes when linking to cloud.
2. Prototype local notes first. Verify empty state, keyboard navigation, reorder, import with regenerated IDs, parent collapse, restore and deleted tasks.
3. Before shared replies, require stable project and task IDs, server-derived authors and per-task read and write permission checks. Keep viewers read-only. Restrict edit and deletion to authorized actors. Render plain text. A mention grants no access.
4. Store shared replies separately from whole-project saves. Queue offline writes with unique IDs. Recheck access on reconnect, reject deleted targets and preserve rejected drafts locally. Test concurrent replies, stale snapshots, revoked membership and duplicate retries. Defer notifications until delivery and privacy rules are explicit.

**Decision** — Hold shared comments until two-account tests prove no leakage or lost replies. No changes to tools or comment storage in this pass.

## Performance and motion

js/mmgr-perf.js remembers a manual choice. After 200 sampled frames, a slow-frame share of at least 40% can prompt the user. It does not automatically switch modes. Keep explicit choices authoritative. If adding Auto later, reduce motion before changing detail and never change the selected skin.

The feature tour follows reduced motion and retains manual navigation. Removing the visible pause control leaves an [accessibility concern](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html) for readers who need to stop rotation. Consider a page-level motion preference.
