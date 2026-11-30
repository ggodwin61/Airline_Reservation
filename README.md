# Northstar Air — Airline Reservation System

Node.js, Express, EJS, and **MySQL 8.0.16+** (InnoDB). Customers register, search departures, book individual passengers and seats, retrieve reservations, and cancel eligible bookings. Administrators manage airports, aircraft, seats, flights, fares, and reservations. Payments and passenger data are fictional.

## Setup

Requires Node.js **22.13+**, npm, and a running MySQL server. Use MySQL, rather than MariaDB, because the schema uses MySQL 8 collations and enforced CHECK constraints.

Create a database and local application account using a MySQL administrator. Choose your own password and use the same value in `.env`:

```sql
CREATE DATABASE airline_reservation CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_cs;
CREATE USER 'airline'@'localhost' IDENTIFIED BY 'replace-with-your-password';
GRANT ALL PRIVILEGES ON airline_reservation.* TO 'airline'@'localhost';
```

From the source directory:

```sh
npm install
cp .env.example .env
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Edit `.env`: set `MYSQL_PASSWORD` and paste the generated value into `SESSION_SECRET`. Adjust the MySQL host, port, user, and database if needed. Then run:

```sh
npm start
```

Open **http://localhost:3001**. Startup creates the schema, persistent MySQL session table, and fictional future demo departures. No manual schema import is required. Repeat starts preserve populated schedules. Use `SEED_DEMO=0` for an empty database or before importing SQLite data.

Dependencies and the MySQL lockfile are present. Use `npm ci` for repeatable installs.

## Move existing SQLite data

The old `airline.db`, backups, and sidecars are retained. Stop the old application before importing; keep the SQLite source and backups until MySQL verification is complete. The importer opens the source read-only and accepts the previous application's **schema version 2**. Older SQLite files must first be upgraded using the previous application.

1. Configure a new empty MySQL database in `.env` and set `SEED_DEMO=0`.
2. Run `npm install`.
3. Import with the absolute path to your existing source:

```sh
npm run db:migrate:sqlite -- /absolute/path/airline.db
npm start
```

The importer preserves table IDs, account password hashes and roles, flight schedules, fares, booking references, passenger/seat history, payments, cancellations, and timestamps. It verifies row counts and rolls back the entire data import on failure. It refuses a populated destination. Schema creation uses MySQL DDL, which is separate from the data transaction; a failed initial schema setup requires a new empty database or restoration. Sessions are recreated in MySQL; users log in again.

## Configuration

| Variable | Purpose |
| --- | --- |
| MYSQL_HOST / MYSQL_PORT | Server address; defaults to 127.0.0.1:3306 |
| MYSQL_DATABASE | Existing database; defaults to airline_reservation |
| MYSQL_USER / MYSQL_PASSWORD | Database credentials |
| MYSQL_URL | Optional mysql:// URL overriding the connection fields; percent-encode special credential characters |
| SEED_DEMO | Set 0 to disable demo seeding; defaults to enabled |
| SESSION_SECRET | Stable private signing secret; production requires at least 32 bytes |
| PORT | HTTP port, default 3001 |
| NODE_ENV | development locally; production requires HTTPS |
| TRUST_PROXY | Set 1 only behind one trusted HTTPS reverse proxy |
| MYSQL_TEST_URL | Dedicated test account with permission to create/drop isolated databases |

`DB_PATH` and `SESSION_DB_PATH` are no longer used. Sessions reside in the configured MySQL database. All stored/displayed flight times are UTC. SQL values use bound parameters; the driver disables multiple statements. Keep `.env`, database exports, and credentials out of Git.

## Accounts and administration

Register at `/register`, then log in. There are no default credentials. New accounts always receive the customer role. To promote an existing local development account:

```sh
npm run admin:promote -- your-account@example.com
```

This command uses the same MySQL settings and refuses production mode. Reload Account to see the Admin link. Admin POSTs require authentication, administrator role, CSRF tokens, and confirmation where applicable.

Customers can book 1–6 passengers on one departure, select individual seats, and cancel future confirmed bookings. Cancellation releases active seats while retaining passenger, seat, payment, and fare history. Guest bookings use automatic seats and public reference/email retrieval. Account bookings require their owner. Payments remain simulated.

Extend only the fictional demo schedule with:

```sh
npm run schedule:extend -- 2026-12-31
```

## Tests

```sh
npm test
```

Driver/transaction unit tests and browser seat-selection tests run without a database. Integration tests are explicitly skipped without `MYSQL_TEST_URL`. To run authentication, customer/admin HTTP, MySQL constraints, rollback, concurrency, and session persistence coverage, configure a dedicated MySQL test account with CREATE/DROP DATABASE privileges:

```sh
MYSQL_TEST_URL='mysql://test_user:password@127.0.0.1:3306/mysql' npm test
```

Each integration fixture creates and drops its own randomly named `airline_test_*` database. Never use production credentials. Latest full MySQL beta validation, run by the developer on October 28, 2026: **108 passed, 0 skipped, 0 failed**, in 16.8 seconds. Earlier results in `docs/testing-report.md` are historical.

## Architecture

- `mysql-client.js`: connection configuration, bound statements, transaction connection isolation.
- `database.js`, `schema.sql`: MySQL schema initialization, constraints/triggers, demo schedule.
- `scripts/migrate-sqlite.js`: explicit read-only SQLite import into an empty MySQL database.
- `session-store.js`, `auth.js`: persistent MySQL sessions, bcrypt, roles, CSRF.
- `reservations.js`, `booking-input.js`, `request-validation.js`: booking/cancellation services and validation.
- `server.js`, `admin-router.js`, `admin-service.js`: customer/admin HTTP routes and services.
- `views`, `public`: EJS templates, styles, optional interactive seat map.

The `github-ready/airline-reservation` copy contains the same source changes. Existing SQLite migration SQL and archived tests are historical references, not runtime MySQL migrations. Real payments, connecting itineraries and partial cancellation are outside the current scope.

## Alpha to beta release gate

See [beta readiness](docs/beta-readiness.md) for the required release checks and participant tasks. Run `npm run test:beta` with MYSQL_TEST_URL configured; it fails if integration tests are skipped. Developer-run full MySQL verification: **108 passed, 0 skipped, 0 failed**. The developer confirmed Safari/Firefox and accessibility checks and all three submitted participant evaluations complete on November 17. See docs/evidence/final-validation.md for the final preparation results.

Login and registration share 20 submissions per IP per 15 minutes. Guest retrieval is limited to 30 attempts per IP per 15 minutes. These limits support a single application instance; see the beta notes before deployment.

## Beta workflow improvements

Guest bookings collect individual details for every passenger and assign seats automatically. Final booking forms use transaction-backed request keys so replaying one submission returns the original reservation. Flight time displays explicitly say UTC. Administrator actions and cancellations are recorded transactionally at `/admin/audit`.

For invited tester recovery, verify the owner’s identity and run `npm run account:reset -- account@example.com`. Deliver the code privately; they redeem it at `/reset-password` within 30 minutes. The code works once and resetting revokes previous sessions. No email service is configured. See [the administrator guide](docs/admin-guide.md).

Startup upgrades existing MySQL databases additively with booking_requests, password_resets and admin_audit tables, recorded as MySQL migration 2. Back up the database before starting the upgraded server. Existing sessions require login again because authentication now binds sessions to the current password. Historical SQLite version 2 is a separate version system.

## Aircraft configuration imports and cabin prices

In Admin → Aircraft templates, preview and import JAL’s Airbus A350-900 X11 (369 seats) or ANA’s Boeing 787-9 (246 seats). Give the new aircraft a unique demo registration. Import creates all seats and stores a configuration snapshot in one audited transaction. Assign it to a new reusable flight and add dated departures. Existing aircraft, flights and booking history are preserved.

These are named airline layouts, not universal manufacturer seating plans. Sources: [JAL A350-900](https://www.jal.co.jp/jp/en/aircraft/conf/359.html) and [ANA 787-9](https://www.ana.co.jp/en/jp/guide/prepare/seatmap/international/b787_9/). Checked October 19, 2026; the JAL row labels use the published 2019 diagram referenced in the template. Maps preserve seat labels, partial rows and cabin blocks while omitting exact geometry and facilities.

Departure price is the Economy base fare. Demo pricing applies 1× Economy, 1.5× Premium economy, 3× Business and 5× First class, rounded to cents per passenger. These are application defaults, not real airline fares. The picker shows seat prices and the selected group total. Signed fare quotes reject intervening price changes before creating a booking; completed request retries return the original booking. Booked passenger fares and simulated payment totals are preserved after fare changes or cancellation. Older bookings retain their existing totals without invented per-passenger history. Guests receive standard Economy seats only.

Premium economy retains the existing economy seat class in the core schema, with its own cabin name and fare category in the configuration and fare snapshot. Imported seat inventories are fixed; import a separate aircraft for a different arrangement. Startup adds MySQL migrations 3 (aircraft configuration snapshots) and 4 (passenger fare snapshots). Back up before the first upgraded start.

For a quick test, open an imported aircraft and click **Create demo flight and try seats**. This creates a tomorrow 10:00 UTC departure with a six-hour duration and $289 Economy base fare, using JFK–LAX when available or the first two airports. It opens the passenger form directly. Repeating the action reuses the same upcoming demo flight. Custom flight/departure forms remain available.

## Native iPhone app

The native SwiftUI client is in `ios/`. See [iPhone setup](ios/README.md) for Xcode simulator instructions. It shares accounts, flights and reservations with the web application through `mobile-api.js`. The developer verified an app-created reservation appeared as Confirmed on the website and changed to Cancelled after cancellation in the app. Developer web checks also verified booking two passengers and seat release after cancellation. These checks do not replace the required three participant evaluations.

## Final classroom submission

Watch the [final project presentation and demonstration](https://youtu.be/Gh5U-NGfpsY). Repository and video URLs are also included in [Links.txt](Links.txt).

All five stage reports are included. Problem_Definition.docx and Problem_Analysis.docx are unchanged copies of the submitted originals. The final assignment does not require public application hosting or migration of old SQLite data. See [recording guide](docs/recording-guide.md) for the video sequence and final commands.

Confirmed and cancelled reservation pages now include **Print / save confirmation**. The print layout preserves reference, traveler seats, original fare and simulated payment/refund status while hiding navigation and action buttons. Use the browser Print dialog to print or save a PDF.

The optional **seed.sql** supplies a small fictional Atlanta–Dallas route with three upcoming departures. Initialize the schema by starting the application once, stop it, then import with `mysql -u airline -p airline_reservation < seed.sql`. Normal startup already provides richer demo inventory; importing the SQL seed is optional. The SQL seed is repeatable and does not replace customer data. Register your own local accounts and use the documented admin promotion command; no passwords are distributed.

Run `npm run submission:package` to create `dist/Northstar-Air-Submission.zip`. The package contains runnable source, rendered-HTML EJS templates, all schema files, seed.sql, five reports, test evidence, development/change logs, recording notes and SHA256SUMS.txt. It excludes secrets, local databases, dependencies, Git metadata and Xcode build/user files. The script uses the ZIP utility included with macOS. The final YouTube URL is included in Links.txt. Include both project links in the separate resume before submission.

Version history and the three final refinements are recorded in [CHANGELOG.md](CHANGELOG.md). The historical alpha, beta and production tags are preserved. See [Codex development log](CODEX_DEVELOPMENT_LOG.md) for available prompts, generated changes, errors, corrections and validation evidence. Existing screenshots/wireframes and the interface inventory are included in Solution_Synthesis.docx.

Final developer verification of the updated suite: **110 passed, 0 failed, 0 skipped, 0 cancelled, 0 todo**. See docs/evidence/final-mysql-tests.txt for the reported result summary.
