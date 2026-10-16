# Northstar Air — Airline Reservation System

A classroom/demo reservation system built with Node.js, Express, EJS-generated HTML, CSS, and SQLite through better-sqlite3. Customers register, log in, search dated flights, enter individual passengers, select seats, retrieve reservations, and cancel eligible bookings. Administrators manage airports, aircraft, seats, reusable flights, departures/fares, and reservations. All passenger data should be fictional; payment records are simulated.

## Requirements

- Node.js **22.9.0 or newer** and npm. A supported Node LTS release is recommended. Validation on this machine used Node 25.8.1 and npm 11.21.0.
- Internet access for the initial dependency install. The running application has no external API or remote-font dependency.
- If a native SQLite prebuilt binary is unavailable for your Node/OS combination, npm may need Python and a C/C++ toolchain (Xcode Command Line Tools on macOS, build tools on Linux/Windows).

Node 22.9+ provides the optional `.env` loading used by the start scripts; see the [Node CLI documentation](https://nodejs.org/download/release/v22.23.0/docs/api/cli.html#--env-file-if-existsfile).

## Install and configure

From the project folder:

```sh
npm ci
cp .env.example .env
node -e "const fs=require('node:fs'),crypto=require('node:crypto');const p='.env';fs.writeFileSync(p,fs.readFileSync(p,'utf8').replace(/^SESSION_SECRET=.*$/m,'SESSION_SECRET='+crypto.randomBytes(32).toString('hex')));"
npm start
```

The secret-generation command changes only the SESSION_SECRET line in your newly copied `.env`; do not run it again if you want to retain existing sessions. The server starts at **http://localhost:3001**. To stop it, press Ctrl+C. Both `npm start` and `npm run admin:promote` automatically load `.env`; exported environment variables take precedence.

`npm ci` installs the exact lock-file dependency versions. `npm install` is also supported when installing/refining dependencies. Do not copy an existing node_modules directory between computers.

Configuration:

| Variable | Purpose |
| --- | --- |
| PORT | Defaults to 3001 |
| NODE_ENV | Use development for a local HTTP classroom demo; production requires HTTPS |
| SESSION_SECRET | Private random signing secret; production requires at least 32 bytes |
| DB_PATH | Optional application SQLite file path; default is airline.db beside the source |
| SESSION_DB_PATH | Optional session file path; default is sessions.db beside the application database |
| TRUST_PROXY | Set to 1 only behind exactly one trusted HTTPS reverse proxy |

Without SESSION_SECRET, development generates a temporary secret and restarting signs users out. Use the configured stable secret above for a reproducible demo. Cookies are HttpOnly and SameSite=Lax; HTTPS development and production use Secure cookies. Production mode requires an HTTPS endpoint/reverse proxy: plain HTTP cannot establish its secure session.

## Database initialization and preservation

The current schema version is **2**, with 11 application tables. Startup automatically initializes an empty database and seeds fictional routes/aircraft/seats and departures for the next 30 days. No manual SQL import is required. Do not manually run schema.sql against an existing database.

Existing records are preserved. Prototype migrations keep departure IDs, booking references, fare totals, and timestamps. Version 2 changes only the historical-seat trigger so never-booked seats can be edited safely. On migration, a standalone pre-v1 or pre-v2 backup is created before transactional changes. Repeat startup detects the current version and does not rerun migration or re-seed a populated schedule. Keep airline.db and its migration backups locally; never delete the existing database to upgrade.

If an existing sample schedule has become entirely past, use a **new, unused demo filename** without removing the original:

```sh
DB_PATH=demo-new.db SESSION_DB_PATH=demo-new-sessions.db npm start
```

This initializes a fresh future demo schedule. Do not use a previously populated old demo file when you need new dates. All stored/displayed schedule times are UTC.

## Accounts and administrator promotion

There are no default login credentials. Visit `/register`, enter fictional account details and a private password, then log in at `/login`. New registrations always have the customer role. Passwords require at least eight characters and no more than 72 UTF-8 bytes; only bcrypt hashes are stored.

After registering the account you want to use as your **local development administrator**, run in another terminal:

```sh
npm run admin:promote -- your-account@example.com
```

The command uses the same `.env` DB_PATH as the server, promotes an existing account only, and refuses NODE_ENV=production. When using an exported alternate DB_PATH, export it in the promotion terminal too. Reload Account to see the Admin link. Do not publish passwords or session secrets.

## Customer demonstration

1. Search by route/date and select a future departure.
2. While logged in, choose 1–6 travelers and update the passenger forms. Enter every passenger's name and birth date; gender is optional.
3. Choose one available seat per passenger using the native dropdowns or optional interactive map. Map seats show Available, Occupied, or the selected passenger number.
4. Confirm. The server revalidates the inputs, seats, and fare inside one transaction. Save the unique reference.
5. Open Account, retrieve the owned reservation, and review passengers, seats, fare, status, and simulated payment.
6. For a future confirmed reservation, choose Cancel Booking, review the confirmation, check the checkbox, and submit. Seats are released; passenger, seat, payment, and cancellation history remains visible.

Guest booking remains available with automatic seats and incomplete companion details. Public reference/email lookup only retrieves guest bookings. It cannot retrieve account bookings or cancel reservations.

## Administrator demonstration

Open `/admin` for counts, recent bookings, and upcoming departures. Shared navigation provides airport, aircraft/seat, reusable-flight, departure/fare, and booking management. Record lists have Create, View, Edit, and Delete actions. Deletes and cancellations require confirmation and a CSRF-protected POST.

Referenced records cannot be deleted. Booked route/schedule/seat identities are protected. Fare is edited on a departure as integer cents (28900 means $289.00); updates do not change previous booking totals. Booking filters cover reference, customer/email, flight, and status. Admin booking/cancellation routes remain separate from customer-owned routes.

## Validation and tests

```sh
npm test
```

The final working-copy run passed **80 tests, 0 failures**. Tests use isolated databases and an in-process HTTP harness; they do not alter airline.db. Coverage includes authentication, sessions, ownership/admin denial, CSRF, input validation, migrations, constraints, concurrent seat booking, rollback, customer/admin cancellation, admin CRUD, protected history, and sanitized errors.

Real-browser validation used Firefox on macOS with desktop and responsive mobile layouts. See [Testing report](docs/testing-report.md) for the exact coverage and remaining checks. This is developer validation, not the three-user course evaluation.

## Architecture and documentation

- server.js: Express factory, sessions, customer/auth routes, safe errors, and static files.
- auth.js / session-store.js: bcrypt authentication, role middleware, CSRF, and separate SQLite sessions.
- reservations.js / booking-input.js / request-validation.js: passenger/seat validation, availability, transactional bookings/cancellations, and common search/email checks.
- admin-router.js / admin-service.js: protected management routes, forms, queries, and integrity policies.
- database.js / db.js / schema.sql / migrations/: database setup, versioned migration, constraints, and demo seed.
- views/ / public/: EJS pages, shared navigation, responsive CSS, and the optional seat-map script.
- test/ / test-support/: isolated automated regression tests.

Read [Project summary](docs/project-summary.md), [User guide](docs/user-guide.md), [Testing report](docs/testing-report.md), [Database design](docs/database-design.md), [Authentication](docs/authentication.md), [Customer flow](docs/customer-booking-flow.md), and [Admin guide](docs/admin-guide.md).

## Known limitations and submission packaging

One dated flight per booking, maximum six passengers, no seat holds, no partial passenger cancellation, and no cancellation after departure. Updating traveler count starts a new passenger form. Guest companion details remain incomplete. Admin lists have no pagination or permanent actor audit trail. Password reset, email verification, and login rate limiting are not implemented. No real payment processing, connecting itineraries, hotels, cars, or loyalty features are included.

For a source ZIP/GitHub submission include source, templates, CSS/JS, package.json, package-lock.json, .env.example, schema.sql, migrations, tests, and docs. Exclude node_modules, .env and secret variants, application/session databases and sidecars, database backups, caches, and debug logs. `.gitignore` covers these runtime/private files; ZIP creation must exclude them separately. Automatic initialization supplies synthetic demo data on a clean installation.

Repository: https://github.com/ggodwin61/Airline_Reservation. Solution_Synthesis.docx documents the interface and workflows. Course version tags/history, other required Word reports, three actual user evaluation sessions, resume, and YouTube/Links.txt evidence must be completed separately.

## Extend the demo schedule

The retained demo schedules have been extended through December 31, 2026. Existing bookings, departures, fares, and the repeating three-day departure pattern are preserved. To extend the configured database again:

```sh
npm run schedule:extend -- 2026-12-31
```

This command loads `.env`, honors `DB_PATH`, and only extends routes using demo aircraft (`DEMO-` registration prefix). Repeating it does not duplicate departures. Admin-created aircraft schedules remain managed through Admin.
