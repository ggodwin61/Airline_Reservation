# Final full suite result

The developer subsequently ran the final updated suite in the configured main project and reported **110 passed, 0 failed, 0 skipped, 0 cancelled, 0 todo**. This supersedes earlier pending final-MySQL notes. See evidence/final-mysql-tests.txt for the reported summary; no full TAP transcript was supplied.

# Final completion update November 17 2026

The developer confirmed Safari/Firefox and accessibility checks complete and all three participant evaluations completed and submitted. Current database-independent validation is 31 passed, 79 skipped, zero failed. A fresh full MySQL attempt was blocked by sandbox EPERM; the historical 108-pass beta result below is not a new execution. See [final validation](evidence/final-validation.md) for current checks. Public hosting and old-data migration are not required.

# Full MySQL beta validation October 28 2026

The developer ran `npm run test:beta` in Terminal against local MySQL 8.4.11 and supplied the complete output: **108 passed, 0 failed, 0 skipped**, in 16.8 seconds. This is developer-provided execution evidence; the coding sandbox cannot connect to local MySQL. Logged forced SQL failures are expected rollback checks whose tests passed.

Workflow test fixtures retain deterministic Economy seats without randomized demo cabin upgrades or passengers. Dedicated aircraft integration tests still exercise cabin imports, pricing and demo occupancy. This removed fixture interference and reduced the observed full-suite runtime from 707.9 to 16.8 seconds. The beta runner now streams output and still fails if any test is skipped.

The developer reported successful web bookings, booking two passengers, cancellation and released seats becoming available. A reservation made in the native SwiftUI app appeared as Confirmed on the website and changed to Cancelled after cancellation in the app. Three actual participant evaluations, screen-reader checks, backup/restore and deployment verification remain outstanding.

The sections below record earlier validation and limitations at their respective dates.

# Quick demo departure validation

Current suite: 27 passed, 77 skipped, zero failed. Added UTC rollover checks and MySQL coverage for the CSRF-protected quick-start action, concurrent retries and bookable aircraft inventory. MySQL coverage remains pending. The action creates a separate demo flight and returns an existing upcoming demo departure on retry.

# Aircraft imports and cabin pricing — current validation

`npm test`: **26 passed, 76 skipped, zero failed**. All 30 templates compile. Added local checks for configuration counts, individual seat labels and missing rows, complete rendering, pricing/rounding, signed quote separation and live total feedback. Four new MySQL tests cover atomic import/rollback, inventory safeguards, cabin fare snapshots/refunds, changed-price rejection/retry, guest Economy assignment and Admin HTTP import. They remain skipped because MySQL access is blocked in this sandbox.

JAL’s published A350 row diagram was inspected in Safari. A full ANA 787 picker fixture was rendered and inspected in Safari; selecting two Business seats at $867 each updated the visible accessible group total to $1,734.00. This fixture does not establish live database booking or import behavior. Manual live MySQL, deployment and mobile checks remain pending.

# Current beta implementation validation — October 19, 2026

Current `npm test`: **20 passed, 72 skipped, 0 failed**. New local checks cover signed booking tokens, complete guest form rendering and validation, UTC labels, recovery validation, rate-limit middleware and password-bound session invalidation. Six new MySQL integration tests cover concurrent request replay, transaction rollback/retry, authenticated HTTP replay, recovery expiry/session revocation, admin audit rollback and additive/repeated schema startup. These integration tests are pending, not passing evidence.

The sandbox rejected TCP and Unix socket access to the running MySQL server. No current live MySQL, browser, assistive-technology, backup/restore or participant validation is claimed. `npm run test:beta` fails without MYSQL_TEST_URL and requires zero skipped tests. See [beta readiness](beta-readiness.md).

The report below records earlier work and historical results.

# Historical SQLite testing report

**MySQL migration note (October 19, 2026):** The report below predates the MySQL conversion. Current validation passed 8 database-independent tests and skipped 66 MySQL integration tests. No live MySQL server or installed mysql2 driver was available; npm registry DNS failed. Run the full suite with MYSQL_TEST_URL after installation.

Review date: October 14, 2026. Developer validation; this is not the required three-user evaluation.

## Automated results

Final working-copy `npm test`: **80 passed, 0 failed, 0 skipped, 0 cancelled**. One redundant security-header test was consolidated into the existing private-file/header test. The pre-review application suite had 74 tests; the six additional tests address malformed search requests, safe 400/413 responses, sanitized 500 diagnostics and rollback, private-file/security headers, malformed email syntax, and manipulated guest fields.

Coverage includes authentication, session expiry/rotation/persistence, CSRF, ownership and role denial, multiple passengers, invalid/duplicate/wrong-aircraft/unavailable seats, concurrent connections, full flights, transaction rollback, customer/admin cancellation, history retention, admin CRUD, fare/time validation, unique constraints and protected deletion. Fault-injection diagnostics are expected passing test evidence.

## Database checks

The original airline.db was retained. Final `PRAGMA integrity_check`: **ok**. `PRAGMA foreign_key_check`: **[]**, zero violations. `PRAGMA user_version`: **2**. Opening the current database twice left all application-table record checksums unchanged and created no additional migration backups. Existing pre-v1/pre-v2 backups remain stored locally. Migration and repeat-start behavior also have automated regression coverage. No schema migration was added in this review.

## Real-browser validation

Firefox 157.0.1 on macOS was operated through native UI. Desktop screenshots/accessibility trees and responsive emulation at **390 × 844, DPR 2** were inspected. Browser data used an isolated temporary application/session database, not the retained airline.db.

| Workflow | Observed result |
| --- | --- |
| Home/search | JFK–LAX date search submitted and future flight selected |
| Registration/login/account | Fictional customer registered, logged in and reached Account |
| Passenger entry | Two distinct names and birth dates accepted |
| Seat selection | 1A selected by mouse and 1B by keyboard Tab/Space; distinct assignments visible |
| Confirmation | Both names/seats, unique reference and $578 total displayed |
| Customer cancellation | Confirmation checkbox/POST succeeded; cancelled booking retained passengers/seats |
| Admin dashboard | Counts, recent bookings and upcoming departures displayed |
| Mobile airport management | Create/edit succeeded; deletion confirmation inspected |
| Admin booking management | Guest/email filter and booking detail displayed; admin cancellation retained history and released allocation |
| Mobile readability | Account, passenger form, dashboard, airport form, cancellation and booking tables inspected; keyboard horizontal table scrolling worked |

Aircraft, seat, reusable-flight and departure CRUD are covered by automated HTTP/service tests but their mutations were not all repeated in the real browser. Airport permanent deletion was left at confirmation: the computer-use policy requires action-time confirmation before irreversible deletion; the requested confirmation was not received. Actual deletion/protected deletion are covered by automated isolated tests.

Firefox later became unavailable to the native control tool (`cgWindowNotFound`), preventing further interactive validation. The final CSP and server-side validation changes passed the full middleware suite; a browser smoke test after restarting the final server remains required. Responsive emulation is not physical-device testing. No Chrome/Safari, screen-reader, full browser accessibility audit or three-user results are claimed.

## Accessibility and usability

Reviewed visible control labels, passenger fieldsets, heading hierarchy, meaningful actions, native keyboard inputs, textual seat availability/selection and booking statuses. Added a skip link and focusable main destination, visible focus outlines, table column scopes, wrapping for long references/cells and narrow layouts, reduced-motion support and larger navigation targets. Focusable horizontal table regions allow keyboard scrolling. Seat dropdowns remain usable without JavaScript. Removed remote font loading so the demo works without runtime internet access. Manual review is not WCAG certification.

## Error handling and security

400 handles invalid input/paths, 403 unauthorized administration/invalid CSRF, 404 missing or unowned records, 409 stale availability, 413 oversized forms, and 500 unexpected faults. Friendly pages hide SQL details and traces. Server diagnostics log method/route and safe error codes/location without submitted bodies, secrets or internal error messages.

Every state-changing form passes session-bound CSRF checks. Login regenerates the session; logout destroys it. Cookies are HttpOnly/SameSite=Lax, Secure in production, with persistent server-side SQLite storage. Production requires a private secret of at least 32 bytes and HTTPS; proxy trust is explicit. Admin middleware covers the /admin router. Customer ownership is checked separately from admin routes; guest lookup excludes account bookings. Password hashes are never template data. SQL values are parameterized; dynamic identifiers come from fixed internal definitions.

CSP limits scripts/styles/forms to self and blocks framing/objects/base URLs. Additional headers include no-store, nosniff and same-origin referrer policy. Only public/ is static. Ignore rules cover .env variants, SQLite files/sidecars/backups, dependencies and debug logs; .env.example remains included. A temporary Git repository verified ignore patterns, since this workspace has no Git history. No fresh online vulnerability-audit result is claimed.

## Reproducibility

A source copy excluding secrets/databases/node_modules installed all **121 packages** from the lockfile using a local registry cache (`npm ci --offline --no-audit --no-fund --cache ./npm-cache`); `npm install` also succeeded. This host used Node 25.8.1/npm 11.21.0. Native modules loaded, startup seeded a new version-2 database with 160 departures, and development admin promotion succeeded. Both the final working source and clean copy passed all 80 tests after consolidation of one redundant header test. README requires Node 22.9+ for built-in optional .env loading. Other operating systems/native build environments still require independent setup verification.

## Files changed

- Runtime/configuration: server.js, auth.js, reservations.js, request-validation.js, package.json, package-lock.json, .env.example, .gitignore.
- UI: public/style.css; views/partials/head.ejs; views/account.ejs, admin.ejs, book.ejs, cancel-booking.ejs, confirmation.ejs, error.ejs, home.ejs, login.ejs, manage.ejs, register.ejs, seats.ejs; views/admin/booking-detail.ejs, bookings.ejs, confirm.ejs, form.ejs, list.ejs, message.ejs, record.ejs.
- Tests: test/final-review.test.js, test/customer-booking.test.js.
- Documentation: README.md; docs/project-summary.md, testing-report.md, user-guide.md, authentication.md, admin-guide.md, customer-booking-flow.md.

No database/schema change, customer redesign or major feature was introduced. Runtime test configuration and logs were kept outside the deliverable or removed; original databases/backups were preserved. There is no Git repository, so the file manifest records this review rather than a verifiable Git diff.

## Remaining limitations

One flight per booking, six passengers, no holds/partial cancellation, incomplete guest companion information, UTC schedules, no admin pagination/permanent actor audit, no email verification/password recovery/login rate limiting. HTTPS deployment, browser compatibility, assistive technologies, and public deployment monitoring need separate validation. Final Word reports, three actual participant evaluations, Git tags/repository, resume and video are separate course deliverables; none were fabricated or published here.

## Schedule extension follow-up

The retained project database was backed up outside the project and extended through December 31, 2026: 320 departures added, 480 total. Existing departures and booking records were preserved. Schema remains 2, integrity is `ok`, and foreign-key violations remain zero. A regression test verifies cadence, fare/duration preservation, end-date coverage, and idempotence. Fresh demo databases now seed through year end with at least 30 days of future flights. The full suite after this change passed 81 tests.

## Cabin seat-map update

The seat picker now renders a cabin outline, cockpit, central aisle, row numbers and seat-shaped controls from existing seat labels. Local tests verify natural row sorting, supported widths, absent-seat gaps, unsupported-label fallback and occupied-seat rendering. Existing seat-selection interaction tests still pass. A standalone fixture was visually inspected in Safari; the live MySQL booking flow and physical mobile interaction were not repeated. Current results: 20 passed, 72 skipped, zero failed.
