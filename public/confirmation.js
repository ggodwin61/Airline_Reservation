const printConfirmation = document.querySelector('[data-print-confirmation]');
if (printConfirmation) printConfirmation.addEventListener('click', () => window.print());
