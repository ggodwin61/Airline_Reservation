CREATE TABLE IF NOT EXISTS booking_passenger_fares (
  booking_id INTEGER NOT NULL,
  passenger_id INTEGER NOT NULL,
  amount_cents INTEGER NOT NULL CHECK(amount_cents >= 0),
  cabin_name VARCHAR(80) NOT NULL,
  fare_type VARCHAR(32) NOT NULL,
  PRIMARY KEY(booking_id,passenger_id),
  FOREIGN KEY(booking_id,passenger_id) REFERENCES booking_passengers(booking_id,passenger_id)
) ENGINE=InnoDB;
