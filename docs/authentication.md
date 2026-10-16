# Authentication and role authorization

The authentication milestone added customer authentication without changing the original version-1 tables. The subsequent administrator milestone upgrades only the seat trigger to version 2; authentication behavior is unchanged. Node.js uses bcrypt, express-session, and a separate SQLite session store implemented with better-sqlite3. No default credentials or administrator-registration endpoint are provided.

## Registration flow

`GET /register` renders the registration form. `POST /register` accepts first_name, last_name, email, password, confirm_password, and the form's CSRF token.

Names are trimmed, required, and limited to 80 characters. Email is trimmed, lowercased, format-checked, and limited to 254 characters. Passwords require at least eight characters and at most 72 UTF-8 bytes; confirmation must match exactly. Passwords are not trimmed. The byte limit prevents bcrypt's silent truncation of longer inputs. The server hashes accepted passwords asynchronously with bcrypt cost 12, which generates a salt. It stores only the resulting password_hash in users.

The database's case-insensitive email UNIQUE constraint remains the final duplicate guard, including concurrent registrations. Both the precheck and a uniqueness failure produce a useful duplicate-email message. Every public registration explicitly sets role to customer, ignoring any submitted role. Validation errors redisplay names/email but never password values. Successful registration redirects to `/login?registered=1`; it does not silently log the customer in.

## Login flow

`GET /login` renders email/password inputs. `POST /login` normalizes email, looks up the user with a parameterized query, and verifies the stored hash using bcrypt.compare. Invalid credentials return HTTP 401 and the same useful message regardless of whether the email exists. An unknown well-formed email still performs bcrypt verification against a dummy hash.

After successful verification, req.session.regenerate destroys the pre-login session and creates a new session ID. The application stores only userId, explicitly saves the session, and redirects to `/account`. Roles, profile data, plaintext passwords, and password hashes are not copied into the session. Subsequent requests reload the user's public fields and role from users, so role changes take effect without another login. Missing/deleted users are treated as logged out.

## Server-side sessions

`session-store.js` implements express-session's get, set, touch, and destroy operations with bound SQLite parameters. It uses a separate sessions.db file by default, with a sessions table containing sid TEXT PRIMARY KEY, data TEXT, and expires_at INTEGER plus an expiry index. It never adds session tables to airline.db. Expired sessions are rejected when read and pruned every 15 minutes. Successful requests refresh an eight-hour idle lifetime. `resave` and `saveUninitialized` are false; viewing an HTML form initializes a session to store its CSRF token.

The browser receives a signed opaque session ID named northstar.sid. Cookies are HttpOnly, SameSite=Lax, restricted to `/`, and expire after eight hours of inactivity. Development uses secure=auto, allowing local HTTP but setting Secure under HTTPS. Production forces Secure and requires a signing secret of at least 32 bytes. HTTP cannot establish a production session; use HTTPS.

Set SESSION_SECRET to a random, private value to retain valid sessions across restarts. Without it, development generates an ephemeral secret and restarting logs users out even though the session file exists. Neither signing secrets nor session files belong in Git. SESSION_DB_PATH can override the store location. TRUST_PROXY=1 is only for deployment behind exactly one trusted HTTPS reverse proxy; by default forwarded headers are not trusted.

`POST /logout` verifies the form token, destroys the server-side session, clears the cookie, and redirects home. A copied cookie cannot revive the destroyed session. GET /logout is not implemented.

## Form protection and template data

All POST forms include a random session-bound CSRF token. The server rejects missing, malformed, mismatched, or expired tokens with HTTP 403. The logout control is a POST form, not a state-changing GET link. Tokens are regenerated when a new session is created at login. SameSite cookies provide additional browser protection.

The attachUser middleware sets req.user and res.locals.currentUser to only id, first_name, last_name, email, and role. Password hashes never reach templates. EJS escapes displayed values. Dynamic pages use Cache-Control: no-store to avoid caching account and authentication content. Parameterized SQL is used for all submitted values.

## Authorization and routes

| Route | Access | Behavior |
| --- | --- | --- |
| GET/POST /register | Public | New customer registration; authenticated GET/POST redirects to Account |
| GET/POST /login | Public | Login; authenticated GET redirects to Account |
| POST /logout | Session and valid form token | Destroys the current session |
| GET /account | requireAuth | Profile and only that user's bookings, including cancelled history |
| GET /account/bookings/:reference | requireAuth plus ownership query | Booking details only when user_id equals the session user's ID; otherwise 404 |
| GET/POST /account/bookings/:reference/cancel | requireAuth plus ownership and eligibility | GET asks for confirmation; POST requires explicit confirmation and CSRF token, then cancels transactionally |
| GET /admin | requireAdmin | Administrator dashboard and management; customer gets 403; anonymous visitor redirects to login |
| GET /, GET /flights/:id | Public | Existing search and flight/booking form |
| POST /flights/:id/seats | requireAuth and valid form token | Validates all individual passengers and renders aircraft seats |
| POST /flights/:id/book | Public with valid form token | Complete account-owned passenger/manual-seat booking when logged in; legacy guest booking otherwise |
| GET/POST /manage, GET /booking/:reference | Public; POST also needs form token | Reference/email lookup for guest bookings only |

requireAuth redirects anonymous visitors to `/login`. requireAdmin independently requires a logged-in user with the current database role admin. Hiding the navigation link is convenience; middleware enforces access even for manually requested URLs. Admins also see only their own bookings through customer account routes; there is no implicit ownership bypass.

## Booking ownership protection

The account list filters by `bookings.user_id = req.user.id`. The account detail query filters by BOTH reference and that ID; another customer's valid reference returns 404. The public lookup and confirmation queries now additionally require user_id IS NULL so knowing a reference and email cannot bypass account ownership.

The booking POST chooses its service method from trusted req.user, not submitted user_id/role/email. Authenticated contact email comes from the user record. The logged-in form now submits validated individual passenger details and required seat choices to `createBooking` inside the original immediate transaction. Guest bookings remain NULL-owned; they are not automatically claimed when someone later registers with the same email. Earlier incomplete account records remain readable.

Cancelled bookings stay in account lists and their detail pages display status, payment refund, and historical seats. The customer cancellation POST requires authentication, exact ownership, a CSRF token, and explicit confirmation, with eligibility and status rechecked inside the transaction. Admins using customer routes cannot bypass another user's ownership. Separate administrative CRUD and booking routes now operate behind requireAdmin; customer routes retain exact ownership checks. See [Customer booking flow](customer-booking-flow.md).

## Development administrator

Register a local account normally with a private password, then run:

```sh
npm run admin:promote -- customer@example.com
```

Use the same DB_PATH as the server if configured. The local command promotes an existing normalized email in a transaction; it does not create accounts, handle passwords, expose a public form, or reset credentials. It refuses to run with NODE_ENV=production. Reloading the existing account session picks up the new role and Admin link. No account was automatically promoted by this milestone.

## Verification and remaining work

`npm test` exercises the real Express middleware, body parsing, EJS rendering, signed cookies, bcrypt verification, and SQLite session storage through an in-process HTTP request/response harness. It binds no network ports. Tests cover successful/invalid/duplicate registration, password hashing and role injection, successful/failed login, session regeneration, logout and stale-cookie rejection, anonymous access denial, account filtering and cancelled history, cross-owner protection through both modern and legacy routes, forged booking owner fields, customer/admin access, live role changes, CSRF rejection, expiry/signature tampering, HTTPS cookie configuration, and session-store reopening.

Existing database migration, booking transaction, cancellation, concurrency, and guest-flow tests remain part of the suite. Developer browser checks are documented in [Testing report](testing-report.md); three-user evaluation remains outstanding. Passenger/seat-selection forms and customer cancellation are implemented in the following customer-flow milestone. Password reset, email verification, authentication rate limiting remain outstanding. Administrator management is implemented; see [Administrator guide](admin-guide.md).

Implementation references: [express-session documentation](https://expressjs.com/en/resources/middleware/session/) and [bcrypt maintainers' documentation](https://github.com/kelektiv/node.bcrypt.js).
