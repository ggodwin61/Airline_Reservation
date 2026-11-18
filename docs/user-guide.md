# User guide — Northstar Air

Use fictional names and passenger information. The app never collects payment card details or charges money. All flight times are UTC.

## Create an account and log in

Choose Register. Enter first/last name, email, password, and matching confirmation. Names and email are required. Email is normalized, and duplicate registrations are rejected. Use at least eight password characters (maximum 72 UTF-8 bytes). After registration, log in with the same email/password. Your account shows your name, email, and owned bookings. Logout ends the session.

There are no supplied passwords. For forgotten passwords, ask the project operator for a one-time recovery code and redeem it at /reset-password. Automatic recovery email and email verification are not configured. If the server says a form expired, reload it before submitting again; if your session expired, log in again.

## Search for a flight

From Home, choose an origin, destination, and optional departure date. Submit Search flights. The date must be valid and today or later, and selected origin/destination must differ. An empty result lets you clear the search or try another date/route. Each result shows flight number, schedule, fare per traveler, and remaining seats. Select a future flight to continue.

If the supplied sample schedule has aged, the maintainer can start a new unused demo database using the README instructions without deleting existing records.

## Book and enter passengers

Log in for individual passenger entry and manual seats. Choose the number of travelers (1–6), then Update passenger forms. Set the count first: updating it clears the old entry form.

For every passenger, enter first name, last name, and a real calendar birth date that is not in the future. Gender is optional. The contact email comes from the account. Continue to seat selection. Validation errors explain what needs correction and retain entered values where practical.

A logged-out guest may use the simpler contact-name/email/traveler-count form. Seats are automatic and individual companion details are not collected. Guest bookings do not appear in later account registrations.

## Choose seats and confirm

Choose one available seat for each passenger from the native dropdowns. With JavaScript enabled, you may instead choose a passenger and click/tap a seat on the map. Keyboard users can Tab to seat buttons and activate with Space/Enter. Available, Occupied, and selected-passenger labels distinguish states independently of color. Occupied seats are disabled; seats selected for another passenger cannot be chosen again.

Review the group total, then Confirm booking. Seats are not held while filling in forms. If a choice has been booked by someone else, the server rolls back the attempt and asks you to select again using current availability. Passenger details remain on the refreshed seat screen. No partial reservation or payment record is left behind.

The confirmation shows a unique reference, route, UTC departure, passenger names, assigned seats, total fare, and simulated payment. Keep the reference.

## View bookings

Choose Account and View reservation. Only your owned reservations are shown; changing a URL cannot reveal another customer's booking. Confirmed and cancelled records stay visible. Owned detail pages also show passenger birth dates/gender where supplied.

For a guest booking, choose Find booking and enter the reference plus booking email. This lookup only retrieves guest records, not account bookings.

## Cancel an owned reservation

Open an eligible confirmed reservation, choose Cancel Booking, read the confirmation, and check the confirmation box. Submit the cancellation button. This cancels the whole group. The booking becomes Cancelled, seats become available again, and its historical passengers/seats/fare/payment remain visible with cancelled_at. No money moves.

You cannot cancel after departure, cancel another user's booking, or cancel the same booking twice. Cancelled details no longer offer the action. Guest lookup offers no cancellation control.

## Basic administrator workflows

A maintainer promotes an already registered development account with `npm run admin:promote -- your-account@example.com`. Reload Account and open Admin. Customers cannot access these pages simply by typing their URLs.

- **Dashboard:** summary counts, recent bookings, upcoming departures.
- **Airports:** create/edit code, name, city, optional region, and country. Codes are uppercase and unique.
- **Aircraft:** create/edit model, unique uppercase registration, and capacity. New aircraft require seat records before they can offer availability.
- **Seats:** filter by aircraft; create/edit number/class. Capacity, aircraft ownership, duplicate numbering, and historical identities are protected.
- **Reusable flights:** choose number, different origin/destination airports, and aircraft.
- **Departures & fares:** choose a flight, valid UTC departure/arrival, and whole cents (28900 = $289.00). Arrival must follow departure.
- **Bookings:** combine reference/customer/email/flight/status filters; open full details and confirm eligible cancellation through the admin interface.

View/Edit/Delete links are on each management list. A Delete link first opens a confirmation screen; it does not delete on GET. Referenced records cannot be deleted, even after bookings are cancelled. Booked schedules/routes/seat identities cannot be changed; correcting the fare does not alter prior booking totals. Constraint errors explain the restriction rather than deleting dependent history.

On small screens, tab/click into a wide table's scroll region and scroll horizontally (keyboard arrows work) to reach remaining columns/actions. Common admin navigation is available on every page. See the [Admin guide](admin-guide.md) for full safeguards.

## Beta updates

Guest booking now asks for a separate booking contact and complete details for every passenger. Set the traveler count before filling the form; changing it starts a new form. Guest seats are assigned automatically. Final form retries return the original booking rather than creating another reservation. Start a new form only when you intend a separate booking. All flight times are explicitly UTC.

If you forget your password, use the Forgot your password link and contact the person who invited you to the beta. They verify your identity and privately issue a reset code. Enter your email, code and new password at /reset-password within 30 minutes. The code works once, and previous sessions are signed out.

## Save a confirmation

Open a confirmed or cancelled reservation and select Print / save confirmation. Choose the browser’s PDF destination to retain a copy. The receipt includes the reference, seats, original total and simulated payment/refund status.
