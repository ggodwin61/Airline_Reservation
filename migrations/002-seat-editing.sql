DROP TRIGGER IF EXISTS seat_identity_immutable;
-- Seats never move between aircraft. Booked seat labels/classes remain historical.
CREATE TRIGGER seat_identity_immutable BEFORE UPDATE OF aircraft_id, seat_number, seat_class ON seats
WHEN NEW.aircraft_id <> OLD.aircraft_id OR (
  (NEW.seat_number <> OLD.seat_number OR NEW.seat_class <> OLD.seat_class) AND
  EXISTS(SELECT 1 FROM booking_passengers WHERE assigned_seat_id = OLD.id)
) BEGIN
  SELECT RAISE(ABORT, 'Cannot change aircraft or historical seat identity');
END;
