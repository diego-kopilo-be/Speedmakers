import { bookingStatusLabels, displayDateTime, request } from './workshop-browser.mjs';

const api = '/api/workshop-admin';
const queue = document.querySelector('#bench-list');
const search = document.querySelector('#bench-search');
const feedback = document.querySelector('#bench-message');
const overview = document.querySelector('#workshop-overview');

function element(tag, value) {
  const node = document.createElement(tag);
  node.textContent = value;
  return node;
}

async function run(operation) {
  feedback.textContent = '';
  try {
    await operation();
  } catch (error) {
    feedback.textContent = error.message || 'Werkvoorraad tijdelijk niet beschikbaar.';
  }
}

function button(label, work) {
  const action = element('button', label);
  action.type = 'button';
  action.onclick = () => run(async () => {
    action.disabled = true;
    try { await work(); } finally { action.disabled = false; }
  });
  return action;
}

function field(title, name, value = '', options = {}) {
  const wrapper = element('label', title);
  const input = document.createElement('input');
  Object.assign(input, { name, value, ...options });
  wrapper.append(input);
  return wrapper;
}

function receiveForm(booking, suggestions) {
  const form = document.createElement('form');
  const counts = document.createElement('div');
  counts.className = 'workshop-grid';
  const options = { type: 'number', min: 0, max: 100, required: true };
  counts.append(field('Ontvangen paar ski’s', 'skis', booking.skis, options),
    field('Ontvangen snowboards', 'snowboards', booking.snowboards, options));
  const fields = document.createElement('div');
  function configureLabels() {
    const { skis, snowboards } = form.elements;
    if (!skis.validity.valid || !snowboards.validity.valid) return;
    const assignments = [...Array(Number(skis.value)).fill('Paar ski’s'), ...Array(Number(snowboards.value)).fill('Snowboard')];
    const current = Array.from(fields.children).map(section =>
      Object.fromEntries([...section.querySelectorAll('input')].map(input => [input.name, input.value])));
    fields.replaceChildren(...assignments.map((type, index) => {
      const row = document.createElement('fieldset');
      row.className = 'workshop-grid';
      const saved = current[index] || {};
      row.append(element('legend', type + ' ' + (index + 1)),
        field('Materiaallabel', 'label', saved.label || suggestions[index], { required: true, maxLength: 24 }),
        field('Merk', 'brand', saved.brand, { maxLength: 120 }),
        field('Kleur', 'color', saved.color, { maxLength: 80 }),
        field('Opmerking', 'notes', saved.notes, { maxLength: 1000 }));
      return row;
    }));
  }
  const save = element('button', 'Ontvangst bevestigen');
  form.append(counts, fields, save);
  counts.onchange = configureLabels;
  form.onsubmit = event => {
    event.preventDefault();
    if (save.disabled) return;
    void run(async () => {
      save.disabled = true;
      try {
        const items = [...fields.children].map(section => Object.fromEntries(
          [...section.querySelectorAll('input')].map(input => [input.name, input.value])
        ));
        await request(api, {
          area: 'workbench', action: 'receive', id: booking.id, items,
          skis: Number(form.elements.skis.value), snowboards: Number(form.elements.snowboards.value),
        });
        await refresh();
        feedback.textContent = 'Ontvangst geregistreerd.';
      } finally {
        save.disabled = false;
      }
    });
  };
  configureLabels();
  return form;
}

const nextStates = { received: ['working', 'ready'], working: ['received', 'ready'], ready: ['working', 'collected'], collected: [] };

function renderBooking(booking, suggestions) {
  const entry = document.createElement('article');
  entry.className = 'workshop-card';
  entry.append(element('h3', booking.name + ' · SM-' + booking.reference_number),
    element('p', bookingStatusLabels[booking.status] + ' · Gewenst ' + booking.due_date.split('-').reverse().join('/')));
  if (booking.notes) entry.append(element('p', booking.notes));
  entry.append(button(booking.priority ? 'Prioriteit verwijderen' : 'Voorrang geven', async () => {
    await request(api, { area: 'planning', action: 'priority', id: booking.id, priority: booking.priority ? 0 : 1 });
    await refresh();
  }));
  if (booking.status === 'planned') {
    const registration = document.createElement('details');
    registration.append(element('summary', 'Ontvangst registreren'));
    registration.addEventListener('toggle', () => {
      if (registration.open && !registration.querySelector('form')) registration.append(receiveForm(booking, suggestions));
    });
    entry.append(registration);
    return entry;
  }
  for (const item of booking.items) {
    const row = document.createElement('div');
    row.className = 'workshop-card';
    row.append(element('h4', 'Label ' + item.label + ' · ' + (item.type === 'ski' ? 'Paar ski’s' : 'Snowboard')),
      element('p', [bookingStatusLabels[item.status], item.brand, item.color, item.notes].filter(Boolean).join(' · ')));
    const actions = document.createElement('div');
    actions.className = 'workshop-actions';
    for (const state of nextStates[item.status]) {
      actions.append(button(bookingStatusLabels[state], async () => {
        await request(api, { area: 'workbench', action: 'item-status', id: item.id, status: state });
        await refresh();
      }));
    }
    row.append(actions);
    entry.append(row);
  }
  return entry;
}

function agenda(title, items) {
  const section = document.createElement('section');
  section.append(element('h3', title));
  if (!items.length) {
    section.append(element('p', 'Geen gepland.'));
    return section;
  }
  const list = document.createElement('ul');
  list.append(...items.map(item => element('li',
    displayDateTime.format(new Date(item.time)) + ' · ' + item.name + ' · SM-' + item.reference)));
  section.append(list);
  return section;
}

async function refresh() {
  const query = encodeURIComponent(search.elements.q.value);
  const [data, stats] = await Promise.all([request(api + '?queue=' + query), request(api + '?overview')]);
  if (document.querySelector('#workshop-admin').hidden) return;
  const bookings = data.bookings.map(booking => renderBooking(booking, data.labels));
  queue.replaceChildren(...(bookings.length ? bookings : [element('p', 'Geen open reservaties gevonden.')]));
  document.querySelector('#bench-count').textContent = data.unfinished + ' stukken ontvangen of in behandeling · ' +
    (data.unfinished * 30) + ' minuten werk';
  overview.replaceChildren(agenda('Afleveringen vandaag', stats.drop), agenda('Afhalingen vandaag', stats.pickup),
    element('p', 'Ontvangen ' + stats.received + ' · in onderhoud ' + stats.working + ' · klaar ' + stats.ready),
    element('p', 'Vrije capaciteit deze week ' + (stats.week.available - stats.week.used) / 2 + ' u'),
    element('p', 'Reservaties met risico op vertraging deze week ' + stats.week.late.length));
}

search.onsubmit = event => { event.preventDefault(); void run(refresh); };
document.addEventListener('workshop:signed-in', () => { void run(refresh); });

document.addEventListener('workshop:signed-out', () => {
  queue.replaceChildren();
  overview.replaceChildren();
  search.reset();
  feedback.textContent = '';
  document.querySelector('#bench-count').textContent = '';
});
