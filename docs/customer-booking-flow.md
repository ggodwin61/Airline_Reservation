# Customer booking and cancellation flow

The customer flow uses MySQL, mysql2, authentication sessions, and the existing Northstar Air interface. One booking contains one flight instance and one to six passengers.

## 1. Search and choose a departure

`GET /` searches by origin, destination, and departure date. `GET /flights/:id` identifies the dated flight instance (not the reusable flight definition). The flight summary includes route, UTC departure/arrival times, available seats, fare per passenger, and the group total. Log in to use individual passenger entry and manual seats.

## 2. Enter individual passengers

Logged-in customers select a traveler count and click **Update passenger forms**. `GET /flights/:id?travelers=N` renders exactly N passenger fieldsets. Updating the count starts a new form; choose the count before filling in the details. Each fieldset collects first name, last name, date of birth, and optional free-text gender. The account email supplies the booking contact; an arbitrary owner ID or email in the submitted form is ignored.

`POST /flights/:id/seats` requires authentication and a session CSRF token. `booking-input.js` parses the flat indexed form fields. The server requires a count from 1–6, rejects out-of-range/extra passenger indexes, repeated scalar values, missing fields, empty or overlong names, control characters, impossible/future birth dates, and overlong gender values. It checks that the departure has not passed and that enough seats remain. Errors retain entered values on the passenger form. No passenger, booking, payment, or allocation rows are written at this stage.

## 3. Choose one seat per passenger

`views/seats.ejs` displays a dropdown for every passenger and a seat map using only seats belonging to the flight's assigned aircraft. Occupied seats are marked **Occupied** and cannot be chosen. A legend distinguishes available, occupied, and selected seats with text and color. The map groups numbered seat labels into a simulated aircraft cabin with row numbers and a center aisle: A–D uses 2–2 seating, A–F uses 3–3, and A–B uses 1–1. Missing seats remain empty spaces; other seat-label formats fall back to an inventory list. The schematic does not claim a specific real aircraft configuration.

With JavaScript, select a passenger and click an available map seat, or use that passenger's native dropdown. Selected seats display their passenger number. Selecting a seat for one passenger disables it in other dropdowns; clicking a seat already selected for another passenger gives a message. Map controls are keyboard focusable, status feedback is announced through an aria-live region, and occupied buttons are disabled. Without JavaScript, the native dropdowns remain fully usable; the map is a read-only availability display. Server checks still reject duplicate choices.

Passenger details travel in escaped hidden fields to the final POST. They are not trusted because a customer can edit them. No seat hold or provisional reservation is created: availability shown on this screen is a snapshot until final confirmation.

## 4. Finalize the transactional booking

`POST /flights/:id/book` revalidates the passenger count, every required field, and one positive safe-integer seat ID per passenger. The route supplies userId from req.user and calls `createBooking(..., requireManualSeats: true)`.

A MySQL transaction locks the departure before checking availability:

1. Reloads the flight and verifies future departure and capacity.
2. Reloads the user and validates all passenger details.
3. Computes and stores the integer-cent fare from the database price, not the browser total.
4. Creates the unique referenced booking and verifies every requested seat belongs to this aircraft, is available for this departure, and is distinct within the group.
5. Creates a fresh passenger snapshot for each traveler, the booking_passengers junction with historical assigned_seat_id and details_complete=1, and active seat allocations.
6. Writes the simulated payment record and commits.

Fresh passenger records are intentional: names and dates of birth are not reliable unique identifiers, and automatically reusing a record could link unrelated people or alter booking history. No passenger deduplication is claimed.

The database UNIQUE(flight_instance_id, seat_id) constraint and existing allocation integrity triggers remain the final seat protection. Any failure rolls back the entire transaction. Seat conflicts return HTTP 409 and a refreshed seat page with passenger data retained, old choices cleared, current occupancy, and a request to select seats again. A flight that has become too full disables confirmation and points the customer to another flight. Malformed passenger data returns HTTP 400 to the passenger form. An expired authenticated session redirects to login instead of downgrading the individual-passenger submission to a guest booking.

## 5. Confirmation and owned booking details

Successful booking redirects to `GET /account/bookings/:reference`. The query requires both the reference and the logged-in user's ID. The page displays reference, route/flight, UTC departure time, confirmed/cancelled status, all passenger names, assigned seat numbers/classes, total fare, and actual simulated-payment records. Owned details also show dates of birth and optional gender. `/account` lists only this user's bookings, including cancelled bookings.

Guest reference/email lookup remains separate and requires user_id IS NULL. It cannot reveal an account booking even when another person knows both reference and email. Guest lookup does not expose dates of birth or offer customer cancellation.

## 6. Confirm cancellation

An owned confirmed booking with a future departure offers **Cancel Booking**, linking to `GET /account/bookings/:reference/cancel`. This GET is a read-only confirmation page; it never cancels anything. The page explains that cancellation affects the entire passenger group and requires an explicit confirmation checkbox.

Only `POST /account/bookings/:reference/cancel` performs cancellation. It requires authentication, ownership, a valid CSRF token, and confirm_cancel=yes. The customer service rechecks ownership and eligibility inside an immediate transaction. Other owners (including admins using these customer routes) receive 404. Missing confirmation receives 400, invalid CSRF receives 403, and already cancelled or departed bookings receive 409. The cancellation timestamp is not rewritten on repeated attempts.

## 7. Release seats and retain history

The transaction changes booking status to cancelled and stores cancelled_at. The existing database trigger deletes only this booking's active seat_allocations and marks its payment simulated_refunded. Booking rows, individual passengers, junctions, historical assigned seats, original fare, payment amount, and creation timestamps remain intact. A trigger or payment-update failure rolls back status, seat release, and refund together.

The detail page then shows cancelled status, cancellation time, simulated refund, and **historical seats**, explaining that the seats have been released. It offers no cancel action. Released seats are immediately available on other booking forms and can be booked again. There is no real refund or payment processor.

## Guest and earlier booking compatibility

Logged-out visitors keep the original contact-name/email/traveler-count form with automatic seats. Those records remain NULL-owned and details_complete=0; unknown companion names and missing birth dates are explicitly identified. Earlier account bookings with incomplete passenger details remain viewable and eligible for cancellation before departure. The old createFormBooking service remains for historical integrations/tests but is no longer used by the logged-in booking route.

## Test evidence and remaining checks

The customer milestone passed all 54 automated tests; the expanded suite including administrator management now passes 74. The suite covers the complete HTTP middleware/session pipeline in isolated databases: traveler-count forms, validation, aircraft-specific occupancy, manual assignments, duplicate/invalid/wrong-aircraft seats, multi-passenger conflicts, stale availability, forced payment failure, confirmation contents, read-only cancellation confirmation, successful cancellation, seat reuse, history retention, second cancellation, missing CSRF/confirmation, cross-owner/admin denial, expired-session routing, departed-flight cancellation, and refund rollback. Existing authentication, migration, integrity, and concurrent-connection tests remain included. Three additional tests execute the actual seat-selector script against a minimal DOM harness to verify seat-map assignment, duplicate-click rejection, selected-state feedback, dropdown availability updates, and duplicate-submit prevention; this is not a real-browser layout check.

Developer Firefox desktop/mobile checks of seats, keyboard navigation, and customer workflows are recorded in [Testing report](testing-report.md). Physical-device and three-user evaluation remain outstanding. Limits remain: one flight per booking, six travelers, no seat holds, no partial passenger cancellation, guest automatic-seat booking only, and no connecting itineraries. Administrator management is documented separately in [Administrator guide](admin-guide.md).

## Beta booking updates

Guest forms now collect names and birth dates for every passenger, with optional gender, a separate contact and automatic seats. Both customer and guest final submissions carry a session-bound signed token. MySQL serializes that request key and stores the resulting booking reference in the same transaction; retries return the same booking. Reusing a completed form with changed details is rejected. A deliberate new booking requires a new form. Legacy incomplete passenger history is preserved. All displayed flight times are UTC.

## Imported cabins and cabin pricing

Imported configurations display their named airline source, multiple cabin sections and two aisles. Every seat shows its fare, and selecting all passengers updates the group total. Departure price is the Economy base: Premium economy 1.5×, Business 3×, First 5×. These are simulated multipliers. The server checks a signed inventory-price quote and asks for review if prices changed. Each passenger receives a stored fare snapshot. Guest bookings use standard Economy only. See [aircraft configuration details](aircraft-configurations.md).
