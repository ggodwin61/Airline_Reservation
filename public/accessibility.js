// Give server validation feedback a predictable keyboard/screen-reader destination.
const alert = document.querySelector('[role="alert"]');
if (alert) {
  alert.setAttribute('tabindex', '-1');
  alert.focus();
}
for (const form of document.querySelectorAll('form')) {
  for (const field of form.querySelectorAll('input:not([type="hidden"]), select, textarea')) {
    field.addEventListener('invalid', () => field.setAttribute('aria-invalid', 'true'));
    field.addEventListener('input', () => {
      if (field.validity.valid) field.removeAttribute('aria-invalid');
    });
  }
}
const current = new URL(window.location.href);
for (const link of document.querySelectorAll('nav a')) {
  const destination = new URL(link.href);
  if (destination.pathname === current.pathname && !destination.hash) link.setAttribute('aria-current', 'page');
}
