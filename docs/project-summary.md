# Project summary — Northstar Air

## Purpose and scope

Northstar Air is a final-term classroom/demo airline reservation application. It demonstrates flight search, multi-passenger reservation integrity, customer ownership, seat selection, cancellation, and administrator maintenance using fictional data and simulated payments. A booking covers one dated departure and at most six travelers. It is not intended as a commercial airline or payment platform.

## Architecture

The browser receives HTML rendered by EJS templates styled with shared responsive CSS. Forms submit to Express GET/POST routes; the optional seat-map JavaScript enhances native seat dropdowns. The server authenticates through bcrypt and express-session, validates submitted data, and uses asynchronous parameterized mysql2 statements. Reservation and administrative services isolate transactional business operations from route rendering. Static files are served only from public/.

Application and session records live in the configured MySQL database. InnoDB transactions, foreign keys, uniqueness, and safeguard triggers protect reservations. Startup initializes an empty schema and optionally seeds demo departures. npm start loads a private .env if present.

## Major features

- Customer registration, login, logout, and an owned-booking account page.
- Search and details for dated flights, with capacity and integer-cent fares.
- Individual passenger names/birth dates, optional gender, and one manual seat per passenger.
- Atomic booking with unique reference, passenger junctions, active seat allocations, and simulated payment.
- Confirmation with names/seats/fare/payment; cancelled confirmations retain historical seats.
- Confirmed POST cancellation before departure, releasing active seats while preserving history.
- Temporary guest booking compatibility with reference/email lookup and automatic seats.
- Administrator dashboard and validated airport, aircraft, seat, reusable-flight, dated-departure/fare, and reservation management.
- Separate administrative cancellation with the same transactional eligibility/release logic.

## Database design

Schema version 2 has User, Airport, Aircraft, Seat, Flight, FlightInstance, Booking, Passenger, BookingPassenger, SeatAllocation, and Payment tables. Reusable flights define number/route/aircraft; instances define UTC departure/arrival and fare. Booking totals and simulated payment amounts preserve integer-cent snapshots.

UNIQUE(flight_instance_id, seat_id) prevents duplicate active seat allocations. Allocation triggers verify booking/passenger/departure/aircraft relationships. BookingPassenger retains assigned_seat_id after allocations are released. Foreign keys use NO ACTION rather than cascading historical deletions. Capacity and immutable-history triggers complement service checks. Version 2 changes only the seat identity trigger; migration backups and data preservation are tested.

## Security approach

Passwords are asynchronously bcrypt-hashed at cost 12. Registration cannot set admin role. Login regenerates and saves a signed server-side session; logout destroys it. Users/roles are reloaded on each request, and password hashes never reach templates. Cookies are HttpOnly, SameSite=Lax, and Secure for HTTPS/production. Production requires a private signing secret and HTTPS; only an explicitly configured trusted proxy is honored.

All state-changing forms use POST with a session-bound CSRF token. Customer details/cancellation require exact session ownership. Admin authorization covers the entire /admin router, including unknown paths and every mutation. Public guest lookup cannot retrieve account bookings. SQL values are bound parameters; dynamic identifiers come only from internal management definitions. EJS escapes displayed data.

Final review added input/date/email checks, safe error pages and server diagnostics, private-file exposure checks, no-store responses, no-sniff/referrer headers, and a same-origin content security policy with framing denied. Runtime secrets, databases, sidecars, and migration backups are ignored by Git and must be omitted from submission ZIPs.

## Customer workflow

Register → log in → search a future departure → select traveler count → enter each passenger → choose distinct available seats → confirm transactionally → retrieve owned confirmation in Account → confirm whole-booking cancellation before departure. Availability is a snapshot until confirmation; stale seats trigger a refreshed selection page with passenger details retained.

## Administrator workflow

Register/promote a local development account, log in, and open Admin. Maintain airports, then aircraft/seats, reusable flights, and dated departures/fares. Review bookings using combined filters and open full admin details. Confirm cancellation through the separate admin POST route. Referenced deletions and changes to booked route/schedule/seat identity are rejected. Fare changes affect new bookings only.

## Validation and usability

The historical SQLite suite passed 80 tests with no failures, including concurrent seat conflicts, booking/cancellation rollback, authorization, migrations, CRUD, and malformed requests. The preserved database passed integrity and foreign-key checks at version 2. A fresh source copy installed dependencies, started with newly seeded data, and ran the suite independently. Firefox desktop and mobile-responsive checks are detailed in the testing report.

Forms have labels, native keyboard controls, readable errors, a shared skip link, visible focus outlines, text-based seat/status indicators, scoped table headers, and horizontally scrollable admin tables. Runtime fonts use local fallbacks for offline reliability.

## Known limitations and course evidence

Single-flight bookings, six travelers, no temporary holds, no partial cancellation, UTC-only schedules and no pagination for entity lists. There is no email verification or automatic recovery email delivery. Guest passenger details, transactional admin audit records, operator-assisted password recovery and per-process rate limits are now implemented. Further browser/OS and assistive-technology testing remains prudent; responsive emulation is not a physical-device test.

The developer confirmed three user evaluations completed and submitted, and Safari/Firefox and accessibility checks complete on November 17. The repository has alpha/beta/production tags and all five Word reports are now included. Resume/video publication and the final local verification are tracked in docs/recording-guide.md and docs/evidence/final-validation.md. No participant details or results are invented.

Final local validation: 31 passed, 79 MySQL-dependent tests skipped, zero failed. The historical developer-run full beta result is 108 passed, zero failed/skipped. The developer subsequently verified the complete current suite: 110 passed, zero failed/skipped/cancelled/todo. Migration of old data is outside the final scope.

Published A350-900 and 787-9 configurations can now be imported from Admin as new aircraft. Multi-cabin maps show different demo fares; passenger fare snapshots and signed inventory quotes protect price history. See aircraft-configurations.md for sources, limitations and validation.
