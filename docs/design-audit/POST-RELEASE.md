# My MaNaGeR release review · PR 120

The owner approved release before live account checks. The previous production version delivered invitations by email, showed shared projects to recipients and displayed new cloud projects on a second device. These are expected behaviours. They have not been reverified on the new release. Simulated Drive tests covered 15, 30 and 60 minute schedules and restore failures.

Use a disposable project, a consenting collaborator and an isolated browser profile. Record the date, revision, device, browser, skin and role. Mark each item pass, failed or deferred. Keep customer data, codes, tokens and private links out of reports.

## First walkthrough

- [ ] 01. Open the homepage in a fresh tab and revisit it from an existing device. Confirm the dashboard leads the tour. Swipe through all five views. Confirm the correct regional examples where possible.
- [ ] 02. Open Projects, create a test project, reload and reopen it. Check the card menu and cancel deletion.
- [ ] 03. Open Settings from both launcher entry points. Test unlock, Back to Projects and recovery navigation without resetting an existing password.
- [ ] 04. Change methodology and status as a manager. Check the centered project heading, tablet menu and phone navigation. Verify definition preferences survive reload.
- [ ] 05. Enter a task and a dependency. Check dates in Gantt, move a Kanban card and check WBS, risk, budget and dashboard totals.
- [ ] 06. In Calculator, confirm currency, tax, units, rates, saved estimate recall and bill totals. Cancel Clear bill and check that all lines remain.
- [ ] 07. Ask the local assistant about Agenda. Answer its follow-up and switch projects. Check that answers stay in the current project.
- [ ] 08. Try each skin and light and dark modes. Check keyboard focus, readable text, long names, small portrait and landscape screens.

## Live checks with a second person or device

- [ ] 09. Invite a viewer. Confirm email arrival, in-app invitation and Shared with me. Verify the viewer can open permitted sections and cannot edit. Revoke test access and verify it ends.
- [ ] 10. Sign into two devices with the same test account. Create a cloud project on A, open it on B, edit on B and reload A. Verify automatic saving without a manual backup.
- [ ] 11. Edit a separate test task offline, reconnect and check both devices for missing or duplicate records.
- [ ] 12. Connect Google Drive, choose 15 minutes, make a change and keep the app open. Verify the actual file and modified time in Drive. Edit again and check the next interval updates it. Repeat with your preferred interval.
- [ ] 13. Restore into an isolated test profile with no valuable local projects. Compare tasks, dates, totals and currency with the original. Never restore over working data.

## Follow-up and retest

- [ ] 14. In the private Error logbook, filter by time, page and action. Check occurrence counts and retry the affected action. Leave unresolved reports open. Some issues produce no log entry.
- [ ] 15. Repeat each failed case after its fix, check adjacent workflows and record the PR, revision and outcome.

### Voice note format

Item number, device, screen, role, what I did, expected result, actual result, whether it repeats, time and time zone. Flag data loss or incorrect access immediately.

### Prompt for the terminal assistant

Read the repository directives, docs/design-audit/THEME-DECISIONS.md and this checklist. Start from current main on a new fix branch. Group my notes by checklist number. Reproduce each issue using test data and the current UI. Prioritize data integrity and permissions. Preserve calculations, regional behaviour, offline sync and MCP integrations. Add regression coverage and capture the affected screens before and after. Run the applicable checks and CI, open a PR, and report each issue as fixed, blocked or awaiting retest. Require fresh approval for merge or deployment.
