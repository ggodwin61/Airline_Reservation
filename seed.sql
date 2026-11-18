-- Optional, repeatable fictional demo inventory for MySQL 8.0.16+.
-- Run npm start once to initialize the complete schema, then stop the server.
-- Import into that application database with: mysql -u airline -p airline_reservation < seed.sql
-- Normal npm start already seeds a larger schedule; this file adds a separate
-- small demo route without deleting or changing existing bookings or accounts.
-- No account passwords, passengers or real payments are included.
START TRANSACTION;
INSERT INTO airports(code,name,city,state,country) VALUES
 ('ATL','Hartsfield-Jackson Atlanta International','Atlanta','GA','US'),
 ('DFW','Dallas Fort Worth International','Dallas','TX','US')
ON DUPLICATE KEY UPDATE code=VALUES(code);
INSERT INTO aircraft(model,registration_number,seat_capacity)
 VALUES ('Course demo aircraft','COURSE-DEMO-01',8)
ON DUPLICATE KEY UPDATE registration_number=VALUES(registration_number);
SET @course_aircraft = (SELECT id FROM aircraft WHERE registration_number='COURSE-DEMO-01');
-- Skip existing seats before insert so the capacity trigger is not invoked on retries.
INSERT INTO seats(aircraft_id,seat_number,seat_class)
SELECT @course_aircraft, labels.seat_number, 'economy' FROM (
 SELECT '1A' seat_number UNION ALL SELECT '1B' UNION ALL SELECT '1C' UNION ALL SELECT '1D'
 UNION ALL SELECT '2A' UNION ALL SELECT '2B' UNION ALL SELECT '2C' UNION ALL SELECT '2D'
) labels WHERE NOT EXISTS (
 SELECT 1 FROM seats existing WHERE existing.aircraft_id=@course_aircraft AND existing.seat_number=labels.seat_number
);
INSERT INTO flights(flight_no,origin_airport_id,destination_airport_id,aircraft_id)
SELECT 'NS 9001', origin.id, destination.id, @course_aircraft
 FROM airports origin CROSS JOIN airports destination WHERE origin.code='ATL' AND destination.code='DFW'
ON DUPLICATE KEY UPDATE flight_no=VALUES(flight_no);
SET @course_flight = (SELECT id FROM flights WHERE flight_no='NS 9001');
INSERT INTO flight_instances(flight_id,departure,arrival,price_cents)
SELECT @course_flight,
 DATE_FORMAT(DATE_ADD(UTC_DATE(), INTERVAL days.offset_days DAY),'%Y-%m-%dT10:00'),
 DATE_FORMAT(DATE_ADD(UTC_DATE(), INTERVAL days.offset_days DAY),'%Y-%m-%dT12:30'),19900
 FROM (SELECT 1 offset_days UNION ALL SELECT 2 UNION ALL SELECT 3) days
ON DUPLICATE KEY UPDATE flight_id=VALUES(flight_id);
COMMIT;
