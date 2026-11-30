# Northstar Air change log

## Final presentation links — November 30, 2026

- Added the completed YouTube presentation to README.md and Links.txt and regenerated the final submission package.

## Final classroom refinements — November 17, 2026

These changes follow the existing production tag; that historical tag has not been moved.

- Printable confirmed/cancelled reservations: a Print / save confirmation action opens the browser print dialog. Print styles hide navigation and action buttons, retain passenger seats, original totals and payment status, and identify fictional records and UTC times. Previously there was no dedicated print action or receipt styling. No database changes.
- Portable SQL demo inventory: seed.sql adds an eight-seat fictional aircraft, Atlanta–Dallas route, and three upcoming departures using relative UTC dates. Repeat imports skip existing inventory and preserve bookings. Previously demo data existed only in JavaScript startup. The normal richer startup seed remains available. The repeat-import integration test passed in the developer-reported final full run: 110 passed, zero failed/skipped/cancelled/todo.
- Repeatable submission packaging: npm run submission:package assembles all five reports, runnable source, schemas, demo seed, tests and documentation with SHA256SUMS.txt. It excludes .env, personal databases, dependencies, Git metadata and build output. Previously the submission had to be assembled manually. ZIP contents and checksums are verified separately during final preparation.

## Existing production snapshot — 1d2e8af

The production tag points to the November 16 Solution Synthesis revision. Compared with beta, its change is documentation only. It must not be described as an earlier release of the November 17 code refinements.

## Beta — 0ab8852

Compared with alpha, beta adds the native iPhone client and authenticated mobile API, richer demo cabin/occupancy fixtures, and testing refinements separating deterministic workflow data from demo inventory. The beta runner streams output and requires zero skips. The developer supplied a full MySQL run of 108 passed, zero failed/skipped on October 28. Web booking/cancellation and app/web status synchronization were also reported.

## Alpha — 3f759b0

The tagged source already includes the MySQL booking application, customer/admin workflows, recovery/audit/retry safeguards, and cabin imports/pricing. Earlier work in these areas must not be presented as newly introduced between the existing alpha and beta tags.

## Evidence and scope

The original Problem Definition and Problem Analysis were submitted earlier and are included unchanged. The developer confirmed Safari/Firefox and accessibility checks and three completed/submitted user evaluations on November 17. Old-data migration and public hosting are outside final submission scope. See docs/evidence and docs/recording-guide.md for current validation and recording instructions.
