# Administrator guide

Northstar Air uses the existing Node.js / Express / EJS interface and MySQL / mysql2 database. Every `/admin` route is protected by the session-based requireAdmin middleware, including create/edit/delete POSTs and booking details. A customer receives 403; an anonymous visitor is redirected to login. All admin POSTs also require the session CSRF token.

## Promote your development account

Register a customer account using your own private password, then run:

```sh
npm run admin:promote -- customer@example.com
```

Use the server's MySQL connection settings. This local development command promotes an existing normalized email in a transaction and refuses NODE_ENV=production. It does not create accounts or reset passwords, and there is no public admin-registration form. Reload your account to see the Admin link. Account role is reloaded from the database on every request. No admin account or password is automatically supplied.

## Dashboard and navigation

`/admin` shows counts for users, airports, aircraft, seats, reusable flights, dated departures, confirmed bookings, and cancelled bookings. It also lists the ten most recent bookings and ten upcoming departures, with links to their management details. Every admin page has a common navigation bar for Dashboard, Airports, Aircraft, Seats, Reusable flights, Departures & fares, and Bookings.

Management lists provide Create, View, Edit, and Delete actions. The Delete link opens a read-only confirmation page; the checkbox and POST button perform deletion. Missing confirmation is rejected. No GET request deletes a record or cancels a booking. Tables use horizontal scrolling on small screens and their scroll regions are keyboard focusable.

## Airport management

At `/admin/airports`, create or edit code, name, city, optional state/region, and country. Codes are trimmed and uppercased, must have 3–8 letters/digits, and remain unique. Other required text fields are limited to 120 characters. Airport options on customer search forms now come from these database records.

An airport referenced by any reusable flight cannot be deleted. Its code cannot change if booking history uses the airport, preserving historical route labels. Names, city, state, and country can still be corrected. An unreferenced airport can be deleted after confirmation.

## Aircraft and seats

At `/admin/aircraft`, create/edit model, registration number, and positive integer capacity. Registration numbers are normalized to uppercase and are unique. Capacity cannot be lowered below the number of existing seats. New aircraft start with no seats: use the aircraft's View / edit seats or Create seat links to build inventory. Capacity is a ceiling; actual seat records determine booking availability.

Aircraft referenced by flights or seats cannot be deleted. Delete unused seats and reusable flights/departures in dependency order where safe; never delete historical reservations to remove an aircraft.

At `/admin/seats`, filter by aircraft and create/edit seat number and class (economy, business, first). Seat numbers are uppercase, 1–12 letters/digits/hyphens, and unique within an aircraft. The same label is permitted on different aircraft. Creating more seats than aircraft capacity is rejected. A seat cannot move between aircraft.

Unused seats may be renamed or reclassified. Once a seat appears in booking history, its number and class cannot change, even after cancellation. Seats referenced by either historical booking passengers or active allocations cannot be deleted. This keeps historical confirmations accurate.

## Reusable flights

`/admin/flights` manages flight number, origin airport, destination airport, and aircraft. References must exist, and origin must differ from destination. Flight numbers are trimmed, uppercased, and whitespace-normalized; common airline-number forms like ns204 and NS 204 normalize to NS 204. Flight numbers remain unique.

A flight with any booking history cannot change its number, route, or aircraft. A flight with dated departures cannot be deleted. Flights with no booking history can be edited; unused flights can be deleted after confirmation.

## Dated departures and fares

`/admin/departures` manages reusable flight, UTC departure, UTC arrival, and fare in integer cents. Enter 28900 for $289.00. Negative, fractional, unsafe-integer, missing, or malformed fare values are rejected. Calendar date/time strings must be valid, and arrival must be later than departure. The combination of reusable flight and departure time is unique.

The schema has no flight-instance status column, so this milestone does not invent a status field. Past schedules may be recorded for historical/demo use; customer booking still rejects departures that have passed.

A departure with confirmed OR cancelled booking history cannot change its reusable flight, departure time, or arrival time, and cannot be deleted. Fare can be updated through its Edit form. Fare updates affect new bookings only: existing bookings' integer-cent totals and payment amounts stay unchanged. An unbooked departure may be edited or deleted after confirmation.

## Booking administration

`/admin/bookings` lists all account and guest bookings. Filters can be combined:

- Reference: literal case-insensitive substring.
- Customer / email: literal substring across stored booking contact and linked account name/email.
- Flight number: normalized literal substring.
- Status: confirmed or cancelled, or all statuses.

Filters use parameterized SQL and literal substring matching rather than interpreting customer text as SQL or wildcard expressions. Empty results have a clear message.

`/admin/bookings/:reference` shows account/guest contact, passengers, names and birth dates where supplied, seat numbers/classes, route, departure, fare, actual simulated payment status, booking status, and cancellation timestamp. Cancelled records retain historical seats. Password hashes are never queried or rendered in these pages.

Admin booking queries are separate from `/account/bookings/:reference`. Even an admin visiting customer account routes can only access their own bookings. Public guest lookup still requires user_id IS NULL.

## Administrative cancellation

For a future confirmed booking, choose Cancel Booking. `GET /admin/bookings/:reference/cancel` is a read-only confirmation screen. Its POST requires the CSRF token and an explicit confirmation checkbox.

`cancelAdminBooking` verifies the actor's current admin role inside the same immediate transaction implementation used by `cancelOwnedBooking`. Only the admin entry point may look up another owner's or a guest's booking. Both apply the same eligibility rules: confirmed, future departure, no second cancellation.

The existing database trigger marks the booking cancelled, records cancelled_at through the shared transaction update, releases active allocations, and updates the existing simulated payment status. It retains booking/passenger/junction/payment history and historical seats. A failure rolls back the entire cancellation. No real payment or refund capability is added.

Successful admin create/edit/delete actions and booking cancellations write an admin_audit row in the same transaction. The record stores actor ID, action, entity, target ID/reference and UTC timestamp. An audit write failure rolls back the action. Review records at /admin/audit, with 50 records per page. History begins with this upgrade; earlier actions have no recorded actor.

## Integrity safeguards and migration

All submitted values are bound parameters. SQL table/column identifiers come only from internal management definitions. Create/edit/delete operations use immediate transactions. Uniqueness violations receive useful HTTP 409 messages, as do foreign-key/trigger restrictions; malformed input receives 400. Missing records receive 404. Foreign keys keep their existing NO ACTION behavior; no cascade deletion of reservation history is introduced.

Schema version 2 changes only the seat_identity_immutable trigger. Version 1 blocked every seat-number edit, preventing the required management operation for even unused seats. `migrations/002-seat-editing.sql` allows unused seat number/class edits, keeps aircraft identity immutable, and protects booked labels/classes. No tables or columns change.

Before upgrading an existing version-1 database, startup writes a standalone `airline.db.pre-v2-*.bak` including committed WAL records, then applies the trigger change transactionally and checks foreign keys. Fresh and prototype databases initialize directly to the latest schema. Do not manually execute schema.sql against an existing database. Keep backups locally and restart the server after upgrading. See [Database design](database-design.md) for backup restoration precautions.

## Verification and limitations

The full `npm test` run passed all 74 tests. Admin tests cover all section/action authorization, dashboard, every management page, create/edit/validation/uniqueness, successful unused-record deletion, referenced-record deletion denial, aircraft capacity, historical seat edits, route/schedule protection, fare snapshot preservation, booking filters/details, account ownership separation, guest/admin cancellation, repeated/past cancellation rejection, cancellation rollback, CSRF, and version-1 migration/backup/idempotency. The full suite also retains customer booking, seat selection, authentication, migration, and concurrent booking tests.

Developer desktop/mobile checks are recorded in [Testing report](testing-report.md), including remaining browser coverage. Lists show all matching records with no pagination; the dashboard shows only ten recent/upcoming items. Booked schedules/routes/seats must be preserved rather than edited. There is no user-management UI, connecting itinerary, or real payment gateway. Entity lists remain unpaginated; the audit history is paginated.

## Invited tester account recovery

Verify the account owner through your established invitation contact. Run `npm run account:reset -- account@example.com` on the server and privately deliver the printed code. The tester enters the code, email and new password at `/reset-password`. Codes expire after 30 minutes, are stored only as hashes and can be used once. Issuing another code invalidates previous codes. Resetting revokes previous logins. Do not place codes in issue trackers, shared logs or screenshots. This is an operator-assisted flow; automatic email delivery is not configured.

## Aircraft templates and cabin fares

See [aircraft configurations](aircraft-configurations.md) for importing the A350-900 and 787-9, assigning flights, layout sources and class pricing. Imports create a new aircraft with an audited seat inventory. The departure price is the Economy base; Premium economy is 1.5×, Business 3× and First 5×. Booking totals and passenger price snapshots remain unchanged after later fare edits.
