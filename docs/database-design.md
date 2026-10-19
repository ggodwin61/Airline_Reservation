# MySQL database foundation

The application uses Node.js and mysql2/promise with MySQL 8.0.16+ and InnoDB. `schema.sql` defines 11 application tables and 12 safeguard triggers; `database.js` initializes them once and records MySQL schema version 1 in `schema_migrations`. This version is independent of the previous SQLite version 2. A named database lock serializes initialization. DDL implicitly commits, so incomplete schema creation is detected and rejected on restart. Use a new empty database or restore a backup after failed setup.

Connections use UTC, UTF-8, strict SQL mode, and bound parameters. `mysql-client.js` pins each transaction to one checked-out pool connection with AsyncLocalStorage. Transaction isolation is READ COMMITTED. Session records use an additional `sessions` table in the same MySQL database.

## Scope and compatibility

One booking covers one dated departure and one to six passengers. A reusable flight is separate from its dated instances. Aircraft have individually numbered seats. Registration, login, logout, customer accounts, and role-protected administrator management are implemented. Individual passenger entry, manual seat selection, and customer cancellation are now implemented. Connecting itineraries and real payments remain outside this milestone.

The existing guest form remains operational. `bookings.user_id` is temporarily nullable only for migrated bookings and the explicit guest compatibility service. The authenticated booking service requires an existing user and associates that user with the booking. Authenticated routes supply the ID from a trusted server session, never from submitted customer input. The logged-in route now calls `createBooking` with complete individual passengers and required manual seats. `createFormBooking` remains a legacy adapter for historical integrations/tests and is no longer used by the customer route.

Guest/migrated records use the contact name for the first passenger, `Unknown / Traveler N` for additional passengers, NULL birth dates and gender, and `details_complete = 0`. Earlier account records from the previous milestone also remain explicitly incomplete. New customer bookings require every passenger's first/last name and valid nonfuture date of birth, optional gender, and a manually requested seat, and store details_complete=1. Guest seats remain automatic. Passenger records are newly created snapshots per booking; names and birth dates are not treated as unique person identifiers.

## Tables and keys

Unless marked NULL, columns are NOT NULL. INTEGER primary keys use AUTO_INCREMENT. String columns use bounded VARCHAR; created_at uses TIMESTAMP DEFAULT CURRENT_TIMESTAMP. The table below describes logical fields; schema.sql supplies exact SQL types. All foreign keys use default NO ACTION referential actions: deleting referenced records is rejected rather than cascading away history.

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

Booking contact fields are deliberate snapshots that keep historical contact details independent of later user changes. `passengers` is the stored count for compatibility; the service inserts exactly that many passenger/junction/allocation rows. Completeness of the entire booking aggregate is enforced by transactional service operations, by the service rather than a cross-table count constraint. Avoid manually creating partial bookings in SQL.

Flight times are ISO-style `YYYY-MM-DDTHH:mm` UTC values, as in the prototype; birth dates are `YYYY-MM-DD`. UI time-zone behavior is unchanged. The service validates passenger birth dates. Administrator forms now validate real UTC calendar values, arrival ordering, references, and safe nonnegative integer fares.

## Secondary indexes and alternate keys

UNIQUE constraints automatically create indexes for alternate keys, including user email, airport code, aircraft registration, aircraft/seat number, flight number, flight/departure time, booking reference, and departure/seat allocation. They are separate from foreign-key definitions.

Explicit nonunique indexes support booking lists by user, bookings by departure, passenger-to-booking lookup, departures by time, payments by booking, and flights by origin/destination. The composite allocation unique indexes also support availability lookup and cancellation's booking-based seat release.

## Booking transaction

`reservations.js` exposes `createBooking({ userId, flightInstanceId, passengers, requireManualSeats })`, legacy `createFormBooking(...)`, and temporary `createGuestBooking(...)` adapters. The customer route sets requireManualSeats=true. All use `db.transaction(...).immediate()`:

1. Begin a MySQL transaction and lock the departure row with SELECT FOR UPDATE before reading availability. Competing bookings for that departure wait until commit or rollback.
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

`cancelBooking({ bookingId, userId })` runs in a MySQL transaction. It accepts the owner or an existing admin user and rejects other callers. This lower-level compatibility service remains for older integrations/tests. Customer `cancelOwnedBooking` and administrative `cancelAdminBooking` now share one MySQL transaction implementation; the admin entry point checks the current admin role and permits guest or other-owner bookings only through protected admin routes. The customer-facing `cancelOwnedBooking({ reference, userId })` rechecks exact ownership inside the transaction, permits only future confirmed bookings, and rejects repeated cancellation. A read-only GET confirmation screen precedes the CSRF-protected customer POST.

It updates status to cancelled and records cancelled_at. A database trigger deletes that booking's active allocations and changes its simulated payments to simulated_refunded. The booking, passenger, junction, historical seat, payment ID, payment amount, and creation timestamps remain stored. A failure during release/refund rolls back the cancellation. Calling the lower-level compatibility service again returns false without rewriting history; the customer service rejects the repeat and its HTTP route returns 409. Cancelled bookings cannot be reactivated.

Payments are simulated records, not money transfers. Updating the record's status preserves the payment row; this milestone does not implement an append-only payment event ledger.

## Import and recovery

Run `npm run db:migrate:sqlite -- /absolute/path/airline.db` with the application stopped, `SEED_DEMO=0`, and an empty MySQL destination. The importer opens a version-2 SQLite source read-only, verifies foreign keys, inserts rows in dependency order, verifies counts, and commits one data transaction. IDs, password hashes, references, fares, timestamps, and cancelled history are retained. Any import failure rolls back inserted data. SQLite files and backups remain untouched. Old sessions are not imported; users log in again.

MySQL schema DDL is separate from the import transaction. Take normal MySQL backups after verification. Existing files under migrations/ describe the previous SQLite upgrade only and are never executed by the MySQL app.

## Verification and edit policy

Run `npm test` with `MYSQL_TEST_URL` for isolated MySQL integration databases. Without it, only database-independent tests run and integration tests report skips. Live MySQL execution was unavailable in the migration workspace; earlier SQLite validation does not establish MySQL compatibility.

Reservation creation locks a departure row before availability checks; competing reservations therefore serialize per departure. Unique allocation constraints remain the final duplicate-seat guard. Cancellation locks the booking row and updates status, refunds, and active inventory atomically. Admin services also protect booked route/schedule identities. The database retains foreign keys, capacity checks, immutable historical seats, and cancellation triggers. Admin cancellation shows a temporary acting-account notice but does not create a durable actor audit field.
