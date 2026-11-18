# Beta readiness

The release target is an invited-user classroom demo with fictional passenger data and simulated payments. This historical invited-beta checklist includes operational checks beyond the final course requirements. The final submission scope and current evidence are recorded in recording-guide.md and evidence/final-validation.md.

## Completed in the current source

- Core customer booking and administrator workflows implemented.
- Session authentication, CSRF, ownership checks and transaction safeguards implemented.
- Login/registration share a limit of 20 submissions per IP per 15 minutes.
- Guest lookup and confirmation retrieval share a limit of 30 attempts per IP per 15 minutes.
- `npm run test:beta` refuses missing MySQL test configuration and fails on skipped tests.

Limits use process memory and reset on restart. Run one application instance for this beta. Multiple instances require a shared limiter store. Configure TRUST_PROXY only for the documented trusted proxy topology; verify client addresses before deployment. Shared networks share an allowance.

## Required before inviting testers

- [x] Configure MYSQL_TEST_URL with a dedicated account permitted to create/drop isolated test databases; run `npm run test:beta` with zero failures and zero skips. Developer supplied complete October 28, 2026 output: 108 passed, 0 failed, 0 skipped.
- Not applicable: migration of old SQLite data is outside the final project scope, as confirmed by the developer on November 17, 2026.
- [x] Browser workflow checks completed in Safari and Firefox, as reported by the developer on November 17, 2026.
- [ ] Verify admin create/edit operations, protected deletion and admin cancellation with fictional records.
- [ ] Retry/double-submit a booking and confirm it cannot create an unintended duplicate; resolve any failure before beta.
- [x] Accessibility checks completed, as reported by the developer on November 17, 2026. Individual assistive-technology and viewport results were not separately supplied.
- Not required for the course submission: the Airline Reservation System Final Term Project guidelines were reviewed on November 17, 2026 and do not require public application hosting or HTTPS deployment. They require a runnable ZIP, accessible GitHub repository and accessible YouTube presentation. HTTPS and proxy verification apply only to an optional hosted release.
- [ ] Take a MySQL backup, restore it to a disposable database and verify booking records.
- [ ] Verify sanitized error logging and recovery after an application restart/database outage.
- [x] Implement and document operator-assisted recovery for invited testers; verify the full reset flow against live MySQL before release.
- [ ] Track remaining issues in a canonical Git repository and tag the reviewed alpha source.

## Tester tasks

The developer confirmed on November 17, 2026 that all three participant evaluations are complete and have been submitted. Participants had limited technical experience. The submitted evaluations are the evidence of their feedback; no additional task results, ratings or participant details are asserted here. This supersedes earlier notes listing the three evaluations as outstanding.

Beta acceptance: all release checks above complete, no unresolved booking-integrity or access-control defects, and a documented feedback channel. Real payments, connecting itineraries and partial cancellation remain outside scope. Pagination for entity lists remains a tracked improvement; review those choices before expanding beyond invited demo use.

## Historical validation limitation

On October 19, 2026, this agent session could not connect to the running local MySQL server: the sandbox rejected both TCP and Unix socket connections. Live MySQL, browser, backup/restore, deployment and participant checks remain pending. Do not label those checks complete based on database-independent tests.

## Current implementation checks

Implemented signed booking form tokens with transactional retry keys, full guest passenger details, explicit UTC labels, transactional admin audit history, operator-assisted password recovery and accessible error focus/native validation feedback. `npm test`: 26 passed, 76 skipped, zero failed. Six new MySQL integration tests cover concurrent retries, rollback/retry, authenticated HTTP replay, recovery, audit rollback and additive schema upgrade; they have not executed in this sandbox. Keyboard/screen-reader testing is still required.

Aircraft configuration imports and cabin-based pricing are implemented; see [configuration and fare notes](aircraft-configurations.md). Run the additional MySQL import/pricing tests before beta, including rollback, quote expiry, snapshot preservation and guest Economy assignment.

## Latest developer validation

On October 28, 2026 the developer supplied a complete successful MySQL beta run: 108 passed, zero failed, zero skipped. Web booking/cancellation and seat release were manually checked. An app-created booking synchronized its Confirmed and Cancelled statuses to the website. Remaining unchecked release tasks above still require separate evidence.

## Developer update — November 17, 2026

The developer confirmed browser and accessibility checks are complete, with browser testing in Safari and Firefox. This supersedes earlier notes listing those checks as outstanding. Migrating old SQLite data is not required for project completion. Backup/restore verification for the current MySQL database remains a separate release check.

## Final full suite verification

The developer subsequently ran the updated suite in the configured main project and reported 110 passed, 0 failed, 0 skipped, 0 cancelled and 0 todo. Final automated validation, including the SQL demo seed test, is complete. See evidence/final-mysql-tests.txt for the result summary.
