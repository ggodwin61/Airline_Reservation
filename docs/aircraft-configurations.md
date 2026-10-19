# Aircraft configurations and demo fares

Use Admin → Aircraft templates → Preview and import. Enter a unique demo registration, then assign the new aircraft when creating a reusable flight and add a dated departure with an Economy base price in cents. To enable Admin on a local development account, use the existing `npm run admin:promote -- account@example.com` command. New imports do not replace any existing aircraft or booked flight.

## Included sources

- JAL Airbus A350-900 X11: 369 seats; First 12, Class J 94, Economy 263. [Current fleet page](https://www.jal.co.jp/jp/en/aircraft/conf/359.html); [published row diagram](https://press.jal.co.jp/en/items/uploads/04APR%20JAL%20Airbus%20A350%20Release.pdf), April 2019, page 3. The diagram was visually inspected through Safari; the current page confirms cabin counts and row ranges.
- ANA Boeing 787-9, 246-seat layout: Business 40, Premium economy 14, Economy 192. [Official seat-map description](https://www.ana.co.jp/en/jp/guide/prepare/seatmap/international/b787_9/), including alternating business rows and incomplete Economy rows.

Both were checked October 19, 2026. Airline layouts vary and can change. These local snapshots are explicitly named configurations. Aircraft geometry, suite/table shapes, facilities and exit eligibility are not modeled. Source links remain visible in preview and customer seat maps. Runtime does not fetch external maps or assets.

## Pricing

| Cabin | Demo multiplier | Example with $289 Economy base |
| --- | --- | --- |
| Economy | 1× | $289.00 |
| Premium economy | 1.5× | $433.50 |
| Business / Class J | 3× | $867.00 |
| First class | 5× | $1,445.00 |

These are simulated application prices, not current airline fares. Admin edits the departure’s base price; multipliers are defined in fare-pricing.js. Per-seat calculations round to integer cents before summing a group. Customers can mix cabins. Guests receive standard Economy seats at the base fare; if too few remain, they are asked to log in and choose another cabin.

The signed quote covers flight, seat IDs, fare categories and prices, excluding occupancy. The reservation transaction locks the departure and inventory and checks this quote before charging the simulated amount. A changed quote returns refreshed prices without creating a booking. The retry record is resolved first, so a successful booking retry returns its original reference and amount even if current prices change.

New passenger fare snapshots preserve category, cabin name and amount. Cancellation preserves them and refunds the original simulated payment. Older imported bookings retain their existing totals; missing passenger fare history is not reconstructed.

## Persistence and safeguards

Startup adds aircraft_cabins and booking_passenger_fares through MySQL migrations 3 and 4 under the existing schema lock. Import creates aircraft, seats, stored layout and audit record atomically. A duplicate registration or failed seat insert rolls back the import. Imported model, capacity and individual seats cannot be edited through Admin; use a separate aircraft for another layout. Booked flights retain their existing history protections.

Local validation currently passes 27 tests; 77 MySQL tests are skipped in this sandbox. New integration coverage for atomic imports, configuration safeguards, mixed-cabin snapshots, changed quotes, guest Economy assignment and HTTP import remains pending live MySQL access.

For a quick test, open an imported aircraft and click **Create demo flight and try seats**. This creates a tomorrow 10:00 UTC departure with a six-hour duration and $289 Economy base fare, using JFK–LAX when available or the first two airports. It opens the passenger form directly. Repeating the action reuses the same upcoming demo flight. Custom flight/departure forms remain available.
