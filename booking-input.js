class BookingValidationError extends Error {}
class SeatSelectionError extends BookingValidationError {}
class CancellationError extends Error {}

function validName(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 80 && !/[\u0000-\u001f\u007f]/.test(value);
}
function validBirthDate(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value && value <= new Date().toISOString().slice(0, 10);
}
function validatePassengers(passengers) {
  if (!Array.isArray(passengers) || passengers.length < 1 || passengers.length > 6) throw new BookingValidationError('Choose 1 to 6 travelers.');
  passengers.forEach((passenger, index) => {
    if (!passenger || typeof passenger !== 'object' || !validName(passenger.first_name) || !validName(passenger.last_name)) {
      throw new BookingValidationError(`Passenger ${index + 1}: enter a first and last name (up to 80 characters each).`);
    }
    if (!validBirthDate(passenger.date_of_birth)) throw new BookingValidationError(`Passenger ${index + 1}: enter a valid date of birth that is not in the future.`);
    if (passenger.gender != null && (typeof passenger.gender !== 'string' || passenger.gender.length > 40 || /[\u0000-\u001f\u007f]/.test(passenger.gender))) {
      throw new BookingValidationError(`Passenger ${index + 1}: gender must be no more than 40 characters.`);
    }
  });
}
function parsePassengers(body) {
  if (typeof body?.passenger_count !== 'string' || !/^[1-6]$/.test(body.passenger_count)) {
    throw new BookingValidationError('Choose 1 to 6 travelers and enter details for each passenger.');
  }
  const count = Number(body.passenger_count);
  const fields = ['first_name', 'last_name', 'date_of_birth', 'gender', 'seat_id'];
  for (const key of Object.keys(body)) {
    if (!key.startsWith('passenger_') || key === 'passenger_count') continue;
    const match = key.match(/^passenger_([0-5])_(first_name|last_name|date_of_birth|gender|seat_id)$/);
    if (!match || Number(match[1]) >= count) throw new BookingValidationError('Passenger details do not match the selected traveler count.');
  }
  const passengers = Array.from({ length: count }, (_, index) => {
    const row = {};
    for (const field of fields) {
      const value = body[`passenger_${index}_${field}`];
      if (value !== undefined && typeof value !== 'string') throw new BookingValidationError('Malformed passenger data. Enter each passenger once.');
      row[field] = typeof value === 'string' ? value.trim() : '';
    }
    return row;
  });
  if (passengers.some(passenger => !passenger.first_name || !passenger.last_name || !passenger.date_of_birth)) {
    throw new BookingValidationError('Passenger details do not match the selected traveler count. Complete every required field.');
  }
  validatePassengers(passengers);
  return passengers;
}
function parseSeatChoices(passengers) {
  return passengers.map(passenger => {
    if (!/^[1-9]\d*$/.test(passenger.seat_id) || !Number.isSafeInteger(Number(passenger.seat_id))) {
      throw new SeatSelectionError('Choose one valid seat for every passenger. Please select seats again.');
    }
    return { ...passenger, seat_id: Number(passenger.seat_id) };
  });
}
function canCancel(booking) {
  return booking.status === 'confirmed' && booking.departure > new Date().toISOString().slice(0, 16);
}
module.exports = { BookingValidationError, SeatSelectionError, CancellationError, validName, validatePassengers, parsePassengers, parseSeatChoices, canCancel };
