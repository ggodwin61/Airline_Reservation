# Northstar Air for iPhone

A native SwiftUI client for the existing Express/MySQL application. Requires Xcode and iOS 17 or newer. No third-party Swift packages are needed.

## Run in the iPhone simulator

1. Restart the Node server from the repository root with `npm start`. This loads the new `/api/mobile` endpoints. Keep MySQL running.
2. Open `ios/NorthstarAir/NorthstarAir.xcodeproj` in Xcode.
3. Select the **NorthstarAir** scheme and an installed **iPhone simulator**.
4. Press **Run** (Command-R).
5. The app connects to `http://localhost:3001`. If your backend uses another port or an HTTPS host, change the address in the app's **Account → Server connection** section.
6. Log in with your existing website account, or register in the app. New account registration is followed by login.

The server address is the origin only, without `/api/mobile` or another path. The app stores only the server address in UserDefaults. Session cookies remain in an ephemeral URLSession; the app does not save your password, and relaunching requires login.

## What is implemented

- Live airport and flight search, optional departure date, aircraft and availability.
- Account registration, login, logout and server configuration.
- One to six passengers with dates of birth.
- Native seat maps with cabin sections, aisle spacing, occupied seats, individual passenger selection and current fares.
- Explicit simulated-payment confirmation; server-side fare verification and idempotent booking retries.
- Account booking history, confirmation, passenger seats, cancellation and simulated refund.
- Dynamic Type, native navigation, dark mode via semantic system colors, VoiceOver seat descriptions and minimum 48-point seat buttons.

Booking and seat selection require an account in this first native version. The website's guest booking, admin tools and password recovery remain available through the website.

## Physical iPhone

Choose a development team under the target's Signing & Capabilities, select your connected iPhone, then Run. On the same Wi-Fi as your Mac, enter the Mac's `.local` hostname and server port in Account, for example `http://your-mac.local:3001`. The Mac's firewall must allow your development server. Accept the iPhone's local-network permission when prompted.

For an off-network backend, use a publicly reachable HTTPS origin with a trusted certificate. The app does not bypass certificate validation. A self-signed localhost HTTPS development server should be replaced with the existing HTTP development server for simulator testing, or a properly trusted HTTPS setup.

## Validation and remaining work

The simulator target builds with code signing disabled. Backend API tests cover sessions, CSRF rotation, fare-token tampering, malformed passenger data, session-derived booking ownership, and explicit cancellation confirmation. The normal backend test suite also runs. Database integration tests require a separate `MYSQL_TEST_URL`; skipped tests are not counted as passed.

Run the complete app flow in Xcode against the running backend before distribution: search → login/register → passengers → seats → simulated payment → confirmation → My trips → cancel. Also verify a seat booked on the web becomes unavailable in the app and vice versa. Simulator launching and live MySQL verification may be unavailable in the coding sandbox even when compilation succeeds.

This is a development app, not an App Store submission. Distribution still requires an app icon, a deployed HTTPS backend, signing, privacy disclosures, and review of applicable account and store requirements.
