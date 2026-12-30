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

## Post-release refinement cycle (2026-12-29, branch `fix/post-release-ui-refinements`)

The first pass over the deployed redesign (SW v783) is on that branch; the service worker moves to `mmgr-shell-v784`. It has not been merged or deployed.

### Confirmed defects fixed

1. **Backup status overstated cloud sync.** The linked chip read "Synced to cloud" while offline, during the 25 second save debounce and after a failed push. It now reads "Syncing" until the server confirms, "Sync needs attention" after a failed push, "Offline, saved here" with no connection, and "Synced to cloud" only on a confirmed save. Reconnecting retries a pending or failed save.
2. **Local-only work looked alarming.** A project kept only on this device read "Not backed up" although autosave had saved it. It now reads "Saved on this device", and "Backed up" only when the file-backup watermark is at or after the last edit.
3. **Drive backup time was taken after upload.** The watermark used the upload finish time, so edits made during the upload counted as covered. It now uses the snapshot's own export time, recorded only after Drive returns a file id. A covered project reads "Backed up to Drive" and the popover footer names the last Drive backup.
4. **Feature cards shifted the page every 5 seconds.** The bento rotation changed the features section height at every size. Card heights are now measured once from the tallest real card in each shape, on load, resize and font load, and the big card is compact and centred. Section height is constant across rotations at desktop, tablet and phone.
5. **No release identity check after deploy.** A merge into `main` does not publish: there is no Workers Build and the deploy is manual (`tools/deploy.cjs`). The post-deploy smoke only checked SEO files, so it stayed green while the old app was live. `tools/verify-live-release.cjs` (`npm run verify:release`) now compares the service-worker version and the exact bytes of `sw.js`, bundles, stylesheets and the five page shells on the live origin.

### Refinements

- Landing previews are presentation images: no zoom links, no hover cursor, no dragging; carousel navigation and scrolling are unchanged.
- Cookie consent is a compact matte card with the same options and consent-gated analytics.
- The gallery screenshots come from the real app with a synthetic demo project whose backup state is genuinely current, in international and Jamaican variants.
- The calculator's "First time here?" prompt sits inside the How to use card with a persistent Tour button, never over the inputs or the sticky results.
- Production console noise (Cloudflare edge-injected inline script blocked by CSP, consent-gated analytics beacon, signed-out API 403s, Google sign-in iframe abort) was classified as expected or third-party. No CSP, auth or privacy rule was weakened.

### Recommendations (need owner approval)

- Run `npm run verify:release` after every deploy, either by adding it to the post-deploy workflow after `verify-live-seo.cjs` or by calling it at the end of `tools/deploy.cjs`. It exits non-zero while the live app differs from the checkout.
- Add "run `npm run verify:release` and read the result" to the deploy checklist, since no workflow publishes on merge.
- The owner's live checks below still stand: Drive schedules and restore, two-device sync, invitations by email, offline edit then reconnect.
