# Project data preservation and sync release baseline

Treat any silent rollback, unauthorized update, missing project, or discarded pending edit as a release blocker. Run against disposable accounts and isolated storage. Never repair a customer project by clearing browser storage, deleting a project or forcing an upload.

## Invariants

1. Each cloud project has one canonical project ID. A browser keeps a working copy for offline use. Accepting an invitation must retain the original ID and display the permitted project name and fields.
2. Every successful save or approved proposal must persist before issuing a revision signal. Clients fetch the authorized projection. A signal must never carry task data, names or credentials. Keep roster access separate.
3. Compare server revisions. A local clock, last opened date, task count or completion percentage cannot choose a winner. Only mark a revision seen after applying and persisting it. Keep the live UI, saved state and revision together through reload and journal recovery.
4. Opening, rendering, refreshing unchanged resources and receiving a snapshot must never queue a user edit. A pending user edit takes precedence over background replacement. Recheck identity, permission, revision and intervening edits when responses arrive.
5. Combine independent owner task changes only with a known common base and stable IDs. Preserve explicit reopenings. Reject ambiguous deletions, collisions, reorderings and divergent edits to the same task. Preserve both copies for owner review when automatic reconciliation is unsafe. Never bypass owner approval, view restrictions or revision checking.
6. Preserve older files and pending work through upgrades. Verify reopen and export before shipping. Test both fresh and previously saved projects. A failed save must stay recoverable and visible. Keep private data out of operator logs.

## Repeat before release

- [ ] Open owner desktop, mobile, editor and viewer sessions. Check the same project ID. Show the connected session count and names only to roster-authorized users. Check disconnect, reconnect and revoked access.
- [ ] Start with 7 of 14 complete. Approve completion of the rest. Without refresh verify 14 of 14, matching revision and stored task IDs on each permitted client. Repeat with 12 of 29. Reopen after an older journal arrives and wait through autosave. Verify no stale upload.
- [ ] Edit on a second device and repeat in the reverse direction. Confirm actual task content, dates and status. Test a deliberate reopening. Compare dashboard health separately from task completion.
- [ ] Add independent tasks while offline, approve a remote change, reconnect under slow networking and retry. Exercise overlapping edits, interrupted saves, storage failure, app restart, stale responses, multiple tabs and ambiguous missing bases. Confirm both versions remain recoverable.
- [ ] Confirm viewers cannot save and editors cannot affect hidden fields. Reject unapproved proposals. Revoke while connected and check access again.
- [ ] Record build, account roles, revisions before and after, expected and observed results, reload result and anonymized evidence. Distinguish local fixtures from real device results.

Automated starting points include npm run verify, tools/qa-revision-pull.cjs, tools/qa-review-sync.cjs and tools/qa-team-ui.cjs. Keep manual cases open until directly observed.
