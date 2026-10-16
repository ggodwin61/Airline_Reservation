(() => {
  const form = document.querySelector('.seat-selection-form');
  if (!form) return;
  const selectors = [...form.querySelectorAll('.passenger-seat')];
  const seats = [...form.querySelectorAll('.seat')];
  const active = document.getElementById('active-passenger');
  const feedback = document.getElementById('seat-feedback');
  form.querySelector('.seat-map-controls').hidden = false;
  function update() {
    selectors.forEach(selector => {
      [...selector.options].forEach(option => {
        option.disabled = Boolean(option.value && selectors.some(other => other !== selector && other.value === option.value));
      });
    });
    seats.forEach(seat => {
      const owner = selectors.findIndex(selector => selector.value === seat.dataset.seatId);
      const occupied = seat.dataset.occupied === 'true';
      seat.disabled = occupied;
      seat.classList.toggle('selected', owner >= 0);
      seat.setAttribute('aria-pressed', String(owner >= 0));
      const state = occupied ? 'Occupied' : owner >= 0 ? `Passenger ${owner + 1}` : 'Available';
      seat.querySelector('.seat-state').textContent = state;
      seat.setAttribute('aria-label', `Seat ${seat.dataset.seatNumber}, ${state}`);
    });
  }
  selectors.forEach((selector, index) => {
    selector.addEventListener('focus', () => { active.value = String(index); });
    selector.addEventListener('change', () => {
      feedback.textContent = 'Seat choice updated. Confirm your booking to reserve your seats.';
      update();
    });
  });
  seats.forEach(seat => seat.addEventListener('click', () => {
    const index = Number(active.value);
    if (selectors.some((selector, n) => n !== index && selector.value === seat.dataset.seatId)) {
      feedback.textContent = 'That seat is selected for another passenger. Choose a different seat.';
      return;
    }
    selectors[index].value = seat.dataset.seatId;
    feedback.textContent = `Seat ${seat.dataset.seatNumber} selected for passenger ${index + 1}.`;
    update();
    const next = selectors.findIndex(selector => !selector.value);
    if (next >= 0) active.value = String(next);
  }));
  form.addEventListener('submit', event => {
    const chosen = selectors.map(selector => selector.value);
    if (new Set(chosen).size !== chosen.length) {
      event.preventDefault();
      feedback.textContent = 'Choose a different seat for each passenger.';
    }
  });
  update();
})();
