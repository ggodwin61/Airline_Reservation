-- MySQL 8.0.16+ (enforced CHECK constraints), InnoDB.
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTO_INCREMENT,
  first_name VARCHAR(120) NOT NULL CHECK(length(trim(first_name)) > 0),
  last_name VARCHAR(120) NOT NULL CHECK(length(trim(last_name)) > 0),
  email VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(120) NOT NULL DEFAULT 'customer' CHECK(role IN ('customer', 'admin')),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs;
CREATE TABLE airports (
  id INTEGER PRIMARY KEY AUTO_INCREMENT,
  code VARCHAR(8) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  city VARCHAR(120) NOT NULL,
  state VARCHAR(120),
  country VARCHAR(120) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs;
CREATE TABLE aircraft (
  id INTEGER PRIMARY KEY AUTO_INCREMENT,
  model VARCHAR(120) NOT NULL,
  registration_number VARCHAR(120) NOT NULL UNIQUE,
  seat_capacity INTEGER NOT NULL CHECK(seat_capacity > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs;
CREATE TABLE seats (
  id INTEGER PRIMARY KEY AUTO_INCREMENT,
  aircraft_id INTEGER NOT NULL,
  FOREIGN KEY (aircraft_id) REFERENCES aircraft(id),
  seat_number VARCHAR(12) NOT NULL,
  seat_class VARCHAR(120) NOT NULL DEFAULT 'economy' CHECK(seat_class IN ('economy', 'business', 'first')),
  UNIQUE(aircraft_id, seat_number)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs;
CREATE TABLE flights (
  id INTEGER PRIMARY KEY AUTO_INCREMENT,
  flight_no VARCHAR(20) NOT NULL UNIQUE,
  origin_airport_id INTEGER NOT NULL,
  FOREIGN KEY (origin_airport_id) REFERENCES airports(id),
  destination_airport_id INTEGER NOT NULL,
  FOREIGN KEY (destination_airport_id) REFERENCES airports(id),
  aircraft_id INTEGER NOT NULL,
  FOREIGN KEY (aircraft_id) REFERENCES aircraft(id),
  CHECK(origin_airport_id <> destination_airport_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs;
CREATE TABLE flight_instances (
  id INTEGER PRIMARY KEY AUTO_INCREMENT,
  flight_id INTEGER NOT NULL,
  FOREIGN KEY (flight_id) REFERENCES flights(id),
  departure VARCHAR(16) NOT NULL,
  arrival VARCHAR(16) NOT NULL,
  price_cents INTEGER NOT NULL CHECK(price_cents >= 0),
  CHECK(arrival > departure),
  UNIQUE(flight_id, departure)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs;
CREATE TABLE bookings (
  id INTEGER PRIMARY KEY AUTO_INCREMENT,
  reference VARCHAR(32) NOT NULL UNIQUE,
  user_id INTEGER,
  FOREIGN KEY (user_id) REFERENCES users(id),
  flight_instance_id INTEGER NOT NULL,
  FOREIGN KEY (flight_instance_id) REFERENCES flight_instances(id),
  first_name VARCHAR(120) NOT NULL,
  last_name VARCHAR(120) NOT NULL,
  email VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci NOT NULL,
  passengers INTEGER NOT NULL CHECK(passengers BETWEEN 1 AND 6),
  status VARCHAR(120) NOT NULL DEFAULT 'confirmed' CHECK(status IN ('confirmed', 'cancelled')),
  total_cents INTEGER NOT NULL CHECK(total_cents >= 0),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cancelled_at VARCHAR(19),
  CHECK((status = 'confirmed' AND cancelled_at IS NULL) OR
        (status = 'cancelled' AND cancelled_at IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs;
CREATE TABLE passengers (
  id INTEGER PRIMARY KEY AUTO_INCREMENT,
  first_name VARCHAR(120) NOT NULL,
  last_name VARCHAR(120) NOT NULL,
  date_of_birth VARCHAR(10),
  gender VARCHAR(120)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs;
CREATE TABLE booking_passengers (
  booking_id INTEGER NOT NULL,
  FOREIGN KEY (booking_id) REFERENCES bookings(id),
  passenger_id INTEGER NOT NULL,
  FOREIGN KEY (passenger_id) REFERENCES passengers(id),
  assigned_seat_id INTEGER NOT NULL,
  FOREIGN KEY (assigned_seat_id) REFERENCES seats(id),
  details_complete INTEGER NOT NULL DEFAULT 1 CHECK(details_complete IN (0, 1)),
  PRIMARY KEY(booking_id, passenger_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs;
CREATE TABLE seat_allocations (
  id INTEGER PRIMARY KEY AUTO_INCREMENT,
  booking_id INTEGER NOT NULL,
  passenger_id INTEGER NOT NULL,
  flight_instance_id INTEGER NOT NULL,
  FOREIGN KEY (flight_instance_id) REFERENCES flight_instances(id),
  seat_id INTEGER NOT NULL,
  FOREIGN KEY (seat_id) REFERENCES seats(id),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(booking_id, passenger_id) REFERENCES booking_passengers(booking_id, passenger_id),
  UNIQUE(flight_instance_id, seat_id),
  UNIQUE(flight_instance_id, passenger_id),
  UNIQUE(booking_id, passenger_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs;
CREATE TABLE payments (
  id INTEGER PRIMARY KEY AUTO_INCREMENT,
  booking_id INTEGER NOT NULL,
  FOREIGN KEY (booking_id) REFERENCES bookings(id),
  amount_cents INTEGER NOT NULL CHECK(amount_cents >= 0),
  payment_status VARCHAR(120) NOT NULL CHECK(payment_status IN ('simulated_paid', 'simulated_refunded')),
  payment_method VARCHAR(120) NOT NULL DEFAULT 'simulated' CHECK(payment_method = 'simulated'),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs;
CREATE INDEX bookings_user_idx ON bookings(user_id);
CREATE INDEX bookings_instance_idx ON bookings(flight_instance_id);
CREATE INDEX booking_passengers_passenger_idx ON booking_passengers(passenger_id);
CREATE INDEX flight_instances_departure_idx ON flight_instances(departure);
CREATE INDEX payments_booking_idx ON payments(booking_id);
CREATE INDEX flights_destination_idx ON flights(destination_airport_id);
CREATE INDEX flights_origin_idx ON flights(origin_airport_id);


DELIMITER $$
CREATE TRIGGER allocation_validate_insert BEFORE INSERT ON seat_allocations FOR EACH ROW BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM bookings b
    JOIN booking_passengers bp ON bp.booking_id = b.id
    JOIN flight_instances fi ON fi.id = b.flight_instance_id
    JOIN flights f ON f.id = fi.flight_id
    JOIN seats s ON s.id = NEW.seat_id
    WHERE b.id = NEW.booking_id AND b.status = 'confirmed'
      AND b.flight_instance_id = NEW.flight_instance_id
      AND bp.passenger_id = NEW.passenger_id AND bp.assigned_seat_id = NEW.seat_id
      AND s.aircraft_id = f.aircraft_id
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Seat allocation does not match booking, passenger, or aircraft';
  END IF;
END$$

CREATE TRIGGER allocation_immutable BEFORE UPDATE ON seat_allocations FOR EACH ROW BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Release and recreate seat allocations instead of updating them';
END$$

CREATE TRIGGER booking_passenger_validate BEFORE INSERT ON booking_passengers FOR EACH ROW BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM bookings b JOIN flight_instances fi ON fi.id = b.flight_instance_id
    JOIN flights f ON f.id = fi.flight_id JOIN seats s ON s.aircraft_id = f.aircraft_id
    WHERE b.id = NEW.booking_id AND b.status = 'confirmed' AND s.id = NEW.assigned_seat_id
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Passenger seat does not belong to booking aircraft';
  END IF;
END$$

CREATE TRIGGER booking_passenger_immutable BEFORE UPDATE ON booking_passengers FOR EACH ROW BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Booking passenger history cannot be overwritten';
END$$

CREATE TRIGGER booking_identity_immutable BEFORE UPDATE ON bookings FOR EACH ROW BEGIN
  IF (NOT (NEW.flight_instance_id <=> OLD.flight_instance_id) OR NOT (NEW.user_id <=> OLD.user_id) OR NOT (NEW.passengers <=> OLD.passengers) OR NOT (NEW.total_cents <=> OLD.total_cents)) THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Booking ownership, departure, count, and fare are immutable';
  END IF;
END$$

CREATE TRIGGER booking_no_reactivation BEFORE UPDATE ON bookings FOR EACH ROW BEGIN
  IF (NOT (NEW.status <=> OLD.status)) AND (OLD.status = 'cancelled' AND NEW.status <> 'cancelled') THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Cancelled bookings cannot be reactivated';
  END IF;
END$$

CREATE TRIGGER booking_cancel_release AFTER UPDATE ON bookings FOR EACH ROW BEGIN
  IF (NOT (NEW.status <=> OLD.status)) AND (OLD.status = 'confirmed' AND NEW.status = 'cancelled') THEN
  DELETE FROM seat_allocations WHERE booking_id = NEW.id;
  UPDATE payments SET payment_status = 'simulated_refunded' WHERE booking_id = NEW.id;
  END IF;
END$$

CREATE TRIGGER aircraft_capacity_insert BEFORE INSERT ON seats FOR EACH ROW BEGIN
  IF ((SELECT COUNT(*) FROM seats WHERE aircraft_id = NEW.aircraft_id) >=
     (SELECT seat_capacity FROM aircraft WHERE id = NEW.aircraft_id)) THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Aircraft seat capacity exceeded';
  END IF;
END$$

CREATE TRIGGER seat_identity_immutable BEFORE UPDATE ON seats FOR EACH ROW BEGIN
  IF (NOT (NEW.aircraft_id <=> OLD.aircraft_id) OR NOT (NEW.seat_number <=> OLD.seat_number) OR NOT (NEW.seat_class <=> OLD.seat_class)) AND (NEW.aircraft_id <> OLD.aircraft_id OR (
  (NEW.seat_number <> OLD.seat_number OR NEW.seat_class <> OLD.seat_class) AND
  EXISTS(SELECT 1 FROM booking_passengers WHERE assigned_seat_id = OLD.id)
)) THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Cannot change aircraft or historical seat identity';
  END IF;
END$$

CREATE TRIGGER aircraft_capacity_update BEFORE UPDATE ON aircraft FOR EACH ROW BEGIN
  IF (NOT (NEW.seat_capacity <=> OLD.seat_capacity)) AND (NEW.seat_capacity < (SELECT COUNT(*) FROM seats WHERE aircraft_id = OLD.id)) THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Capacity cannot be less than existing seats';
  END IF;
END$$

CREATE TRIGGER flight_aircraft_update BEFORE UPDATE ON flights FOR EACH ROW BEGIN
  IF (NOT (NEW.aircraft_id <=> OLD.aircraft_id)) AND (NEW.aircraft_id <> OLD.aircraft_id AND EXISTS (
  SELECT 1 FROM bookings b JOIN flight_instances fi ON fi.id = b.flight_instance_id WHERE fi.flight_id = OLD.id
)) THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Cannot change aircraft for a flight with booking history';
  END IF;
END$$

CREATE TRIGGER instance_flight_update BEFORE UPDATE ON flight_instances FOR EACH ROW BEGIN
  IF (NOT (NEW.flight_id <=> OLD.flight_id)) AND (NEW.flight_id <> OLD.flight_id AND EXISTS (
  SELECT 1 FROM bookings WHERE flight_instance_id = OLD.id
)) THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Cannot change flight for a departure with booking history';
  END IF;
END$$
DELIMITER ;
