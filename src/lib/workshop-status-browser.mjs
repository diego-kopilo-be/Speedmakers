import { bookingStatusLabels, dateFormatter, displayDateTime, request } from './workshop-browser.mjs';

const api = '/api/workshop-status';
const token = location.hash.slice(1);
if (location.hash) history.replaceState(null, '', location.pathname);
const feedback = document.querySelector('#customer-message');
const panel = document.querySelector('#customer-booking');
const form = document.querySelector('#customer-pickup');
const date = form.elements.namedItem('date');
const select = form.elements.namedItem('time');
const button = form.querySelector('button');
const change = document.querySelector('#customer-change');
let active;
date.min = dateFormatter.format(new Date());

function paragraph(text) {
  const element = document.createElement('p');
  element.textContent = text;
  return element;
}

function render(booking, message = '') {
  const heading = document.createElement('h2');
  heading.textContent = 'Reservatie SM-' + booking.reference_number;
  const ready = booking.status === 'ready';
  if (ready) {
    panel.replaceChildren(heading, paragraph(booking.pickup_at
      ? 'Afhalen · ' + displayDateTime.format(new Date(booking.pickup_at))
      : 'Je materiaal is klaar.'));
  } else {
    panel.replaceChildren(heading, paragraph(bookingStatusLabels[booking.status]),
      paragraph(booking.skis + ' paar ski’s · ' + booking.snowboards + ' snowboard(s)'),
      paragraph('Afleveren · ' + displayDateTime.format(new Date(booking.drop_at))),
      paragraph('Gewenst klaar tegen ' + booking.due_date.split('-').reverse().join('/')));
  }
  panel.hidden = false;
  form.hidden = !ready || Boolean(booking.pickup_at);
  change.hidden = !ready || !booking.pickup_at;
  feedback.textContent = message;
}

change.onclick = () => {
  form.hidden = false;
  change.hidden = true;
  feedback.textContent = '';
  date.focus();
};

date.onchange = async () => {
  active?.abort();
  select.replaceChildren(new Option('Kies een tijdslot', ''));
  if (!date.value) return;
  const controller = new AbortController();
  active = controller;
  try {
    const data = await request(api, { token, action: 'slots', date: date.value }, controller.signal);
    if (controller.signal.aborted) return;
    select.append(...data.slots.map(slot => new Option(slot.start + ' – ' + slot.end, slot.start)));
    feedback.textContent = data.slots.length ? '' : 'Geen vrije afhaalmomenten. Kies een andere datum.';
  } catch (error) {
    if (!controller.signal.aborted) feedback.textContent = error.message;
  }
};

form.onsubmit = async event => {
  event.preventDefault();
  if (button.disabled) return;
  button.disabled = true;
  try {
    const result = await request(api, { token, action: 'pickup', date: date.value, time: select.value });
    form.reset();
    select.replaceChildren(new Option('Kies eerst een datum', ''));
    render(result.booking, 'Je afhaalmoment is opgeslagen.');
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    button.disabled = false;
  }
};

if (token) {
  request(api, { token, action: 'status' })
    .then(({ booking }) => render(booking))
    .catch(error => { feedback.textContent = error.message; });
} else {
  feedback.textContent = 'Open de persoonlijke link uit je WhatsApp-bericht of e-mail van Speedmakers.';
}
