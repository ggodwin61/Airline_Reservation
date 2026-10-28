# Beta readiness

The release target is an invited-user classroom demo with fictional passenger data and simulated payments. This checklist is a release gate, not a claim of completed validation.

## Completed in the current source

- Core customer booking and administrator workflows implemented.
- Session authentication, CSRF, ownership checks and transaction safeguards implemented.
- Login/registration share a limit of 20 submissions per IP per 15 minutes.
- Guest lookup and confirmation retrieval share a limit of 30 attempts per IP per 15 minutes.
- `npm run test:beta` refuses missing MySQL test configuration and fails on skipped tests.

Limits use process memory and reset on restart. Run one application instance for this beta. Multiple instances require a shared limiter store. Configure TRUST_PROXY only for the documented trusted proxy topology; verify client addresses before deployment. Shared networks share an allowance.

## Required before inviting testers

- [x] Configure MYSQL_TEST_URL with a dedicated account permitted to create/drop isolated test databases; run `npm run test:beta` with zero failures and zero skips. Developer supplied complete October 28, 2026 output: 108 passed, 0 failed, 0 skipped.
- [ ] Verify SQLite import against a disposable destination; compare preserved users, bookings, passenger/seat history and payment records. Keep the original backup.
- [ ] In Chrome and Safari, test registration, login, search, two passengers, distinct seats, confirmation, account history, cancellation and seat release.
- [ ] Verify admin create/edit operations, protected deletion and admin cancellation with fictional records.
- [ ] Retry/double-submit a booking and confirm it cannot create an unintended duplicate; resolve any failure before beta.
- [ ] Complete the booking flow with keyboard only and a screen reader; inspect a narrow mobile viewport.
- [ ] Deploy one instance behind HTTPS; verify Secure cookies and client-IP handling.
- [ ] Take a MySQL backup, restore it to a disposable database and verify booking records.
- [ ] Verify sanitized error logging and recovery after an application restart/database outage.
- [x] Implement and document operator-assisted recovery for invited testers; verify the full reset flow against live MySQL before release.
- [ ] Track remaining issues in a canonical Git repository and tag the reviewed alpha source.

## Tester tasks

Invite three actual participants. Give each fictional passenger data and ask them to register, find a flight, book two travelers, choose seats, retrieve their booking and cancel it. Record task completion, confusing steps, device/browser and actual feedback. Record bugs with reproduction steps, expected/actual behavior and severity. Do not collect real passenger/payment information.

Beta acceptance: all release checks above complete, no unresolved booking-integrity or access-control defects, and a documented feedback channel. Real payments, connecting itineraries and partial cancellation remain outside scope. Pagination for entity lists remains a tracked improvement; review those choices before expanding beyond invited demo use.

## Historical validation limitation

On October 19, 2026, this agent session could not connect to the running local MySQL server: the sandbox rejected both TCP and Unix socket connections. Live MySQL, browser, backup/restore, deployment and participant checks remain pending. Do not label those checks complete based on database-independent tests.

## Current implementation checks

Implemented signed booking form tokens with transactional retry keys, full guest passenger details, explicit UTC labels, transactional admin audit history, operator-assisted password recovery and accessible error focus/native validation feedback. `npm test`: 26 passed, 76 skipped, zero failed. Six new MySQL integration tests cover concurrent retries, rollback/retry, authenticated HTTP replay, recovery, audit rollback and additive schema upgrade; they have not executed in this sandbox. Keyboard/screen-reader testing is still required.

Aircraft configuration imports and cabin-based pricing are implemented; see [configuration and fare notes](aircraft-configurations.md). Run the additional MySQL import/pricing tests before beta, including rollback, quote expiry, snapshot preservation and guest Economy assignment.

## Latest developer validation

On October 28, 2026 the developer supplied a complete successful MySQL beta run: 108 passed, zero failed, zero skipped. Web booking/cancellation and seat release were manually checked. An app-created booking synchronized its Confirmed and Cancelled statuses to the website. Remaining unchecked release tasks above still require separate evidence.
