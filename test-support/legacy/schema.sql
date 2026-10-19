CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  first_name TEXT NOT NULL CHECK(length(trim(first_name)) > 0),
  last_name TEXT NOT NULL CHECK(length(trim(last_name)) > 0),
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'customer' CHECK(role IN ('customer', 'admin')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE TABLE airports (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  state TEXT,
  country TEXT NOT NULL
) STRICT;
CREATE TABLE aircraft (
  id INTEGER PRIMARY KEY,
  model TEXT NOT NULL,
  registration_number TEXT NOT NULL UNIQUE,
  seat_capacity INTEGER NOT NULL CHECK(seat_capacity > 0)
) STRICT;
CREATE TABLE seats (
  id INTEGER PRIMARY KEY,
  aircraft_id INTEGER NOT NULL REFERENCES aircraft(id),
  seat_number TEXT NOT NULL,
  seat_class TEXT NOT NULL DEFAULT 'economy' CHECK(seat_class IN ('economy', 'business', 'first')),
  UNIQUE(aircraft_id, seat_number)
) STRICT;
CREATE TABLE flights (
  id INTEGER PRIMARY KEY,
  flight_no TEXT NOT NULL UNIQUE,
  origin_airport_id INTEGER NOT NULL REFERENCES airports(id),
  destination_airport_id INTEGER NOT NULL REFERENCES airports(id),
  aircraft_id INTEGER NOT NULL REFERENCES aircraft(id),
  CHECK(origin_airport_id <> destination_airport_id)
) STRICT;
CREATE TABLE flight_instances (
  id INTEGER PRIMARY KEY,
  flight_id INTEGER NOT NULL REFERENCES flights(id),
  departure TEXT NOT NULL,
  arrival TEXT NOT NULL,
  price_cents INTEGER NOT NULL CHECK(price_cents >= 0),
  CHECK(arrival > departure),
  UNIQUE(flight_id, departure)
) STRICT;
CREATE TABLE bookings (
  id INTEGER PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  user_id INTEGER REFERENCES users(id),
  flight_instance_id INTEGER NOT NULL REFERENCES flight_instances(id),
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE,
  passengers INTEGER NOT NULL CHECK(passengers BETWEEN 1 AND 6),
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK(status IN ('confirmed', 'cancelled')),
  total_cents INTEGER NOT NULL CHECK(total_cents >= 0),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cancelled_at TEXT,
  CHECK((status = 'confirmed' AND cancelled_at IS NULL) OR
        (status = 'cancelled' AND cancelled_at IS NOT NULL))
) STRICT;
CREATE TABLE passengers (
  id INTEGER PRIMARY KEY,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  date_of_birth TEXT,
  gender TEXT
) STRICT;
CREATE TABLE booking_passengers (
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  passenger_id INTEGER NOT NULL REFERENCES passengers(id),
  assigned_seat_id INTEGER NOT NULL REFERENCES seats(id),
  details_complete INTEGER NOT NULL DEFAULT 1 CHECK(details_complete IN (0, 1)),
  PRIMARY KEY(booking_id, passenger_id)
) STRICT;
CREATE TABLE seat_allocations (
  id INTEGER PRIMARY KEY,
  booking_id INTEGER NOT NULL,
  passenger_id INTEGER NOT NULL,
  flight_instance_id INTEGER NOT NULL REFERENCES flight_instances(id),
  seat_id INTEGER NOT NULL REFERENCES seats(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(booking_id, passenger_id) REFERENCES booking_passengers(booking_id, passenger_id),
  UNIQUE(flight_instance_id, seat_id),
  UNIQUE(flight_instance_id, passenger_id),
  UNIQUE(booking_id, passenger_id)
) STRICT;
CREATE TABLE payments (
  id INTEGER PRIMARY KEY,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  amount_cents INTEGER NOT NULL CHECK(amount_cents >= 0),
  payment_status TEXT NOT NULL CHECK(payment_status IN ('simulated_paid', 'simulated_refunded')),
  payment_method TEXT NOT NULL DEFAULT 'simulated' CHECK(payment_method = 'simulated'),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX bookings_user_idx ON bookings(user_id);
CREATE INDEX bookings_instance_idx ON bookings(flight_instance_id);
CREATE INDEX booking_passengers_passenger_idx ON booking_passengers(passenger_id);
CREATE INDEX flight_instances_departure_idx ON flight_instances(departure);
CREATE INDEX payments_booking_idx ON payments(booking_id);
CREATE INDEX flights_destination_idx ON flights(destination_airport_id);
CREATE INDEX flights_origin_idx ON flights(origin_airport_id);

-- Foreign keys alone cannot verify that a seat belongs to the departure's aircraft.
CREATE TRIGGER allocation_validate_insert BEFORE INSERT ON seat_allocations BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM bookings b
    JOIN booking_passengers bp ON bp.booking_id = b.id
    JOIN flight_instances fi ON fi.id = b.flight_instance_id
    JOIN flights f ON f.id = fi.flight_id
    JOIN seats s ON s.id = NEW.seat_id
    WHERE b.id = NEW.booking_id AND b.status = 'confirmed'
      AND b.flight_instance_id = NEW.flight_instance_id
      AND bp.passenger_id = NEW.passenger_id AND bp.assigned_seat_id = NEW.seat_id
      AND s.aircraft_id = f.aircraft_id
  ) THEN RAISE(ABORT, 'Seat allocation does not match booking, passenger, or aircraft') END;
END;
CREATE TRIGGER allocation_immutable BEFORE UPDATE ON seat_allocations BEGIN
  SELECT RAISE(ABORT, 'Release and recreate seat allocations instead of updating them');
END;
CREATE TRIGGER booking_passenger_validate BEFORE INSERT ON booking_passengers BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM bookings b JOIN flight_instances fi ON fi.id = b.flight_instance_id
    JOIN flights f ON f.id = fi.flight_id JOIN seats s ON s.aircraft_id = f.aircraft_id
    WHERE b.id = NEW.booking_id AND b.status = 'confirmed' AND s.id = NEW.assigned_seat_id
  ) THEN RAISE(ABORT, 'Passenger seat does not belong to booking aircraft') END;
END;
CREATE TRIGGER booking_passenger_immutable BEFORE UPDATE ON booking_passengers BEGIN
  SELECT RAISE(ABORT, 'Booking passenger history cannot be overwritten');
END;
CREATE TRIGGER booking_identity_immutable BEFORE UPDATE OF flight_instance_id, user_id, passengers, total_cents ON bookings BEGIN
  SELECT RAISE(ABORT, 'Booking ownership, departure, count, and fare are immutable');
END;
CREATE TRIGGER booking_no_reactivation BEFORE UPDATE OF status ON bookings
WHEN OLD.status = 'cancelled' AND NEW.status <> 'cancelled' BEGIN
  SELECT RAISE(ABORT, 'Cancelled bookings cannot be reactivated');
END;
-- Even direct SQL cancellation releases seats while keeping historical rows.
CREATE TRIGGER booking_cancel_release AFTER UPDATE OF status ON bookings
WHEN OLD.status = 'confirmed' AND NEW.status = 'cancelled' BEGIN
  DELETE FROM seat_allocations WHERE booking_id = NEW.id;
  UPDATE payments SET payment_status = 'simulated_refunded' WHERE booking_id = NEW.id;
END;
CREATE TRIGGER aircraft_capacity_insert BEFORE INSERT ON seats
WHEN (SELECT COUNT(*) FROM seats WHERE aircraft_id = NEW.aircraft_id) >=
     (SELECT seat_capacity FROM aircraft WHERE id = NEW.aircraft_id) BEGIN
  SELECT RAISE(ABORT, 'Aircraft seat capacity exceeded');
END;
-- Seats never move between aircraft. Booked seat labels/classes remain historical.
CREATE TRIGGER seat_identity_immutable BEFORE UPDATE OF aircraft_id, seat_number, seat_class ON seats
WHEN NEW.aircraft_id <> OLD.aircraft_id OR (
  (NEW.seat_number <> OLD.seat_number OR NEW.seat_class <> OLD.seat_class) AND
  EXISTS(SELECT 1 FROM booking_passengers WHERE assigned_seat_id = OLD.id)
) BEGIN
  SELECT RAISE(ABORT, 'Cannot change aircraft or historical seat identity');
END;
CREATE TRIGGER aircraft_capacity_update BEFORE UPDATE OF seat_capacity ON aircraft
WHEN NEW.seat_capacity < (SELECT COUNT(*) FROM seats WHERE aircraft_id = OLD.id) BEGIN
  SELECT RAISE(ABORT, 'Capacity cannot be less than existing seats');
END;
CREATE TRIGGER flight_aircraft_update BEFORE UPDATE OF aircraft_id ON flights
WHEN NEW.aircraft_id <> OLD.aircraft_id AND EXISTS (
  SELECT 1 FROM bookings b JOIN flight_instances fi ON fi.id = b.flight_instance_id WHERE fi.flight_id = OLD.id
) BEGIN
  SELECT RAISE(ABORT, 'Cannot change aircraft for a flight with booking history');
END;
CREATE TRIGGER instance_flight_update BEFORE UPDATE OF flight_id ON flight_instances
WHEN NEW.flight_id <> OLD.flight_id AND EXISTS (
  SELECT 1 FROM bookings WHERE flight_instance_id = OLD.id
) BEGIN
  SELECT RAISE(ABORT, 'Cannot change flight for a departure with booking history');
END;
