# SQLite database foundation

This milestone uses Node.js and `better-sqlite3`, not MySQL. The current schema is version 2, defined in `schema.sql`; `database.js` applies it automatically. Every connection opened by the application enables foreign keys, WAL journaling, and a five-second busy timeout. Tables use SQLite STRICT types. All IDs are integer keys. Monetary values are nonnegative INTEGER cents.

## Scope and compatibility

One booking covers one dated departure and one to six passengers. A reusable flight is separate from its dated instances. Aircraft have individually numbered seats. Registration, login, logout, customer accounts, and role-protected administrator management are implemented. Individual passenger entry, manual seat selection, and customer cancellation are now implemented. Connecting itineraries and real payments remain outside this milestone.

The existing guest form remains operational. `bookings.user_id` is temporarily nullable only for migrated bookings and the explicit guest compatibility service. The authenticated booking service requires an existing user and associates that user with the booking. Authenticated routes supply the ID from a trusted server session, never from submitted customer input. The logged-in route now calls `createBooking` with complete individual passengers and required manual seats. `createFormBooking` remains a legacy adapter for historical integrations/tests and is no longer used by the customer route.

Guest/migrated records use the contact name for the first passenger, `Unknown / Traveler N` for additional passengers, NULL birth dates and gender, and `details_complete = 0`. Earlier account records from the previous milestone also remain explicitly incomplete. New customer bookings require every passenger's first/last name and valid nonfuture date of birth, optional gender, and a manually requested seat, and store details_complete=1. Guest seats remain automatic. Passenger records are newly created snapshots per booking; names and birth dates are not treated as unique person identifiers.

## Tables and keys

Unless marked NULL, columns are NOT NULL. INTEGER primary keys have SQLite's implicit row-ID generation behavior. TEXT timestamps default to CURRENT_TIMESTAMP where specified. All foreign keys use default NO ACTION referential actions: deleting referenced records is rejected rather than cascading away history.

| Table | Columns and primary key | Foreign keys | Unique constraints and rules |
| --- | --- | --- | --- |
| users | id INTEGER **PK**; first_name TEXT; last_name TEXT; email TEXT; password_hash TEXT; role TEXT default customer; created_at TEXT default timestamp | None | email UNIQUE with case-insensitive comparison; role CHECK customer/admin; nonempty names |
| airports | id INTEGER **PK**; code TEXT; name TEXT; city TEXT; state TEXT NULL; country TEXT | None | code UNIQUE |
| aircraft | id INTEGER **PK**; model TEXT; registration_number TEXT; seat_capacity INTEGER | None | registration_number UNIQUE; capacity > 0 |
| seats | id INTEGER **PK**; aircraft_id INTEGER; seat_number TEXT; seat_class TEXT default economy | aircraft_id → aircraft.id | UNIQUE(aircraft_id, seat_number); class CHECK economy/business/first |
| flights | id INTEGER **PK**; flight_no TEXT; origin_airport_id INTEGER; destination_airport_id INTEGER; aircraft_id INTEGER | origin_airport_id and destination_airport_id → airports.id; aircraft_id → aircraft.id | flight_no UNIQUE; origin differs from destination |
| flight_instances | id INTEGER **PK**; flight_id INTEGER; departure TEXT; arrival TEXT; price_cents INTEGER | flight_id → flights.id | UNIQUE(flight_id, departure); arrival > departure; fare >= 0 |
| bookings | id INTEGER **PK**; reference TEXT; user_id INTEGER NULL; flight_instance_id INTEGER; first_name TEXT; last_name TEXT; email TEXT; passengers INTEGER; status TEXT default confirmed; total_cents INTEGER; created_at TEXT default timestamp; cancelled_at TEXT NULL | user_id → users.id; flight_instance_id → flight_instances.id | reference UNIQUE; count 1–6; fare >= 0; status CHECK confirmed/cancelled; cancellation timestamp required exactly when cancelled |
| passengers | id INTEGER **PK**; first_name TEXT; last_name TEXT; date_of_birth TEXT NULL; gender TEXT NULL | None | New logged-in passenger entry requires a valid birth date; earlier/guest unknown values remain NULL |
| booking_passengers | booking_id INTEGER; passenger_id INTEGER; assigned_seat_id INTEGER; details_complete INTEGER default 1; composite **PK(booking_id, passenger_id)** | booking_id → bookings.id; passenger_id → passengers.id; assigned_seat_id → seats.id | completeness CHECK 0/1; stored seat preserves historical assignment after release |
| seat_allocations | id INTEGER **PK**; booking_id INTEGER; passenger_id INTEGER; flight_instance_id INTEGER; seat_id INTEGER; created_at TEXT default timestamp | (booking_id, passenger_id) → booking_passengers composite PK; flight_instance_id → flight_instances.id; seat_id → seats.id | UNIQUE(flight_instance_id, seat_id); UNIQUE(flight_instance_id, passenger_id); UNIQUE(booking_id, passenger_id) |
| payments | id INTEGER **PK**; booking_id INTEGER; amount_cents INTEGER; payment_status TEXT; payment_method TEXT default simulated; created_at TEXT default timestamp | booking_id → bookings.id | amount >= 0; status CHECK simulated_paid/simulated_refunded; method CHECK simulated |

Booking contact fields are deliberate snapshots that keep historical contact details independent of later user changes. `passengers` is the stored count for compatibility; the service inserts exactly that many passenger/junction/allocation rows. Completeness of the entire booking aggregate is enforced by transactional service operations, not by a SQLite cross-table count constraint. Avoid manually creating partial bookings in SQL.

Flight times are ISO-style `YYYY-MM-DDTHH:mm` UTC values, as in the prototype; birth dates are `YYYY-MM-DD`. UI time-zone behavior is unchanged. The service validates passenger birth dates. Administrator forms now validate real UTC calendar values, arrival ordering, references, and safe nonnegative integer fares.

## Secondary indexes and alternate keys

UNIQUE constraints automatically create indexes for alternate keys, including user email, airport code, aircraft registration, aircraft/seat number, flight number, flight/departure time, booking reference, and departure/seat allocation. They are separate from foreign-key definitions.

Explicit nonunique indexes support booking lists by user, bookings by departure, passenger-to-booking lookup, departures by time, payments by booking, and flights by origin/destination. The composite allocation unique indexes also support availability lookup and cancellation's booking-based seat release.

## Booking transaction

`reservations.js` exposes `createBooking({ userId, flightInstanceId, passengers, requireManualSeats })`, legacy `createFormBooking(...)`, and temporary `createGuestBooking(...)` adapters. The customer route sets requireManualSeats=true. All use `db.transaction(...).immediate()`:

1. Acquire the SQLite write reservation before reading availability. With WAL, readers can continue; competing writers wait up to the busy timeout.
2. Load the departure and actual available seat count. Reject missing/past departures, invalid traveler counts, insufficient capacity, missing users, invalid contact details, and invalid individual passenger details.
3. Calculate total cents from the current departure fare and passenger count. Store that total as an immutable fare snapshot.
4. Generate a random reference and insert the booking. References have a UNIQUE constraint; a collision aborts safely rather than producing duplicates.
5. Check all explicit seat choices first. The customer workflow requires every seat explicitly; only guest/legacy service paths allow automatic seats. Insert each passenger, booking_passenger, and active allocation.
6. Insert one simulated payment matching the total and commit.

Any failure, including a seat constraint or payment insert failure, rolls back every row. SQL values are bound through prepared statements. Static schema SQL and fixed internal test table names are not constructed from user input.

## Duplicate seat protection and integrity

The ordinary table constraint `UNIQUE(flight_instance_id, seat_id)` permits only one active allocation per seat per dated departure. This is database protection even when application availability checks race or are bypassed. Seats can be reused on different departures.

An insertion trigger additionally verifies that the booking is confirmed, the passenger belongs to that booking, the allocation references that booking's departure and historical seat, and the seat belongs to the departure's aircraft. Other triggers prevent mutation of allocation identities and historical junction rows, aircraft capacity overflow, aircraft changes for any seat and number/class changes for booked seats, booking ownership/departure/count/fare changes, and aircraft/flight changes that would invalidate booking history.

Only `seat_allocations` represents active inventory. `booking_passengers.assigned_seat_id` is historical and is not used to subtract available seats.

## Cancellation and seat release

`cancelBooking({ bookingId, userId })` runs in an immediate transaction. It accepts the owner or an existing admin user and rejects other callers. This lower-level compatibility service remains for older integrations/tests. Customer `cancelOwnedBooking` and administrative `cancelAdminBooking` now share one immediate-transaction implementation; the admin entry point checks the current admin role and permits guest or other-owner bookings only through protected admin routes. The customer-facing `cancelOwnedBooking({ reference, userId })` rechecks exact ownership inside the transaction, permits only future confirmed bookings, and rejects repeated cancellation. A read-only GET confirmation screen precedes the CSRF-protected customer POST.

It updates status to cancelled and records cancelled_at. A database trigger deletes that booking's active allocations and changes its simulated payments to simulated_refunded. The booking, passenger, junction, historical seat, payment ID, payment amount, and creation timestamps remain stored. A failure during release/refund rolls back the cancellation. Calling the lower-level compatibility service again returns false without rewriting history; the customer service rejects the repeat and its HTTP route returns 409. Cancelled bookings cannot be reactivated.

Payments are simulated records, not money transfers. Updating the record's status preserves the payment row; this milestone does not implement an append-only payment event ledger.

## Safe migration and recovery

Before the database-foundation milestone, the actual database had 160 flights, zero bookings, two tables, and user_version 0. Integrity and foreign-key checks passed.

For a recognized prototype database, startup creates a standalone `airline.db.pre-v1-<timestamp>-<random>.bak` using parameterized VACUUM INTO. This includes committed WAL content. Backup files are ignored by Git and should be retained locally.

An immediate transaction renames the old tables, creates the new schema, creates reusable flights/aircraft/seats/airports, and imports old departures with their original IDs. Existing `/flights/:id` URLs therefore still identify the same departures. Legacy bookings retain IDs, references, original email/contact values, totals, and timestamps. They receive passenger/junction/allocation/payment records, with unknown personal fields explicitly incomplete. Finally, the migration checks foreign keys, drops the old tables, and sets user_version to the latest version (2). It never deletes airline.db.

If a legacy booking exceeds capacity or a reused flight number has inconsistent route/capacity, migration aborts and the original schema and data remain intact. Unexpected schema versions are rejected. Reopening the latest version does not repeat migration. Demo flights are seeded only into an empty departure table; startup no longer extends the schedule each day or replaces existing data.

For recovery, stop every process using the database, preserve the current database and its WAL/SHM sidecars separately, then restore the standalone backup as airline.db without mixing it with old sidecars. Correct the cause before restarting, since startup will attempt migration again. Backups contain reservation data and should not be published.

## Verification

Run `npm test`. Tests use isolated temporary databases, including a legacy database with a two-passenger booking. Coverage includes successful and failed migration, backup verification, startup idempotency, persistent records, user-owned and guest bookings, integer fares, duplicate requested/active seats, wrong-aircraft seats, full flights, invalid birth dates, database constraints, forced mid-booking and mid-cancellation failures, owner/admin checks, cancellation and seat reuse, and two worker connections competing concurrently for one seat.

The earlier authentication milestone introduced no application-schema migration and retained version 1; the administrator milestone now upgrades the seat trigger to version 2. Session infrastructure uses a separate `sessions.db` with sid TEXT PRIMARY KEY, data TEXT NOT NULL, expires_at INTEGER NOT NULL, and an expiry index. Account ownership queries filter by the trusted user ID. Public reference/email queries additionally require user_id IS NULL, preventing a legacy-route ownership bypass. Guest history is never automatically attached to a newly registered email. See [Authentication design](authentication.md).

Tests now exercise the full Express middleware and session-cookie pipeline using in-process HTTP request/response objects without opening network sockets. This verifies body parsing, sessions, authorization, CSRF checks, and route/template behavior. Customer passenger entry, manual seat assignment, and cancellation require no schema changes; historical assigned_seat_id already supports cancelled confirmations. Browser layout tests and real user evaluation remain outstanding. See [Customer booking flow](customer-booking-flow.md) for validation, conflict handling, cancellation policy, and test coverage.


## Administrator compatibility migration and edit policy

Version 2 changes only seat_identity_immutable, with no new tables or columns. Version 1 rejected every UPDATE of seat_number/aircraft_id. The new trigger permits unused seat number/class edits while forbidding movement between aircraft and any number/class change when booking_passengers references the seat (including cancelled history). Both schema.sql and migrations/002-seat-editing.sql define the same guard. Existing version-1 files receive a standalone pre-v2 backup before the transactional trigger migration and foreign-key check. Fresh/prototype databases initialize directly to the latest schema. Existing data is not rewritten.

Admin service operations also protect historical presentation: airport codes used in booking history cannot change; booked reusable-flight number/route/aircraft and booked departure flight/schedule cannot change. Fare changes remain allowed and do not update booking/payment fare snapshots. Aircraft capacity cannot shrink below actual seats. FK restrictions prohibit deletion of referenced airports, aircraft, seats, flights, and departures. These admin edit policies are enforced inside immediate service transactions; SQLite foreign keys, uniqueness, capacity, and historical-seat triggers provide additional database guards. Direct SQL outside the application does not enforce every admin route/schedule policy, so use the management service for edits.

Administrative cancellation displays the acting account in a one-time session notice but adds no durable actor-audit field. Details are in the [Administrator guide](admin-guide.md).
