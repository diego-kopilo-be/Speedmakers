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
  const quantities = document.createElement('details');
  const quantitySummary = element('summary', 'Aantallen aanpassen');
  const counts = document.createElement('div');
  counts.className = 'workshop-grid';
  const options = { type: 'number', min: 0, max: 100, required: true };
  counts.append(field('Ontvangen paar ski’s', 'skis', booking.skis, options),
    field('Ontvangen snowboards', 'snowboards', booking.snowboards, options));
  const fields = document.createElement('div');
  function configureLabels() {
    const { skis, snowboards } = form.elements;
    if (!skis.validity.valid || !snowboards.validity.valid) return;
    const assignments = [
      ...Array.from({ length: Number(skis.value) }, (_, index) => ['Paar ski’s', index + 1]),
      ...Array.from({ length: Number(snowboards.value) }, (_, index) => ['Snowboard', index + 1]),
    ];
    const existing = new Map(Array.from(fields.children, row => [row.dataset.material, row]));
    const retainedLabels = new Set(assignments.map(([type, number]) =>
      existing.get(type + number)?.querySelector('input[name="label"]').value).filter(Boolean));
    const pool = suggestions.filter(label => !retainedLabels.has(label));
    quantitySummary.textContent = skis.value + ' paar ski’s · ' + snowboards.value + ' snowboard(s) – aanpassen';
    fields.replaceChildren(...assignments.map(([type, number]) => {
      const material = type + number;
      if (existing.has(material)) return existing.get(material);
      const row = document.createElement('fieldset');
      row.dataset.material = material;
      row.className = 'workshop-intake-item';
      const extras = document.createElement('details');
      extras.append(element('summary', 'Meer gegevens'),
        field('Merk', 'brand', '', { maxLength: 120 }),
        field('Kleur', 'color', '', { maxLength: 80 }),
        field('Opmerking', 'notes', '', { maxLength: 1000 }));
      row.append(element('legend', type + ' ' + number),
        field('Materiaallabel', 'label', pool.shift(), { required: true, maxLength: 24 }), extras);
      return row;
    }));
  }
  const save = element('button', 'Ontvangst bevestigen');
  quantities.append(quantitySummary, counts);
  form.append(quantities, fields, save);
  counts.oninput = configureLabels;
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
  const entry = document.createElement('details');
  entry.className = 'workshop-disclosure workshop-record';
  entry.dataset.booking = booking.id;
  const summary = document.createElement('summary');
  const title = document.createElement('span');
  title.className = 'workshop-record-title';
  title.append(element('strong', booking.name), element('small',
    'SM-' + booking.reference_number + ' · ' + (booking.skis + booking.snowboards) + ' stuks'));
  const badge = element('span', bookingStatusLabels[booking.status]);
  badge.className = 'workshop-badge';
  badge.dataset.status = booking.status;
  summary.append(title, badge);
  const body = document.createElement('div');
  body.className = 'workshop-disclosure-body';
  body.append(element('p', 'Gewenst ' + booking.due_date.split('-').reverse().join('/')));
  if (booking.notes) body.append(element('p', booking.notes));
  const options = document.createElement('details');
  options.append(element('summary', 'Meer opties'), button(booking.priority ? 'Prioriteit verwijderen' : 'Voorrang geven', async () => {
    await request(api, { area: 'planning', action: 'priority', id: booking.id, priority: booking.priority ? 0 : 1 });
    await refresh();
  }));
  entry.append(summary, body);
  if (booking.status === 'planned') {
    const registration = document.createElement('details');
    registration.append(element('summary', 'Ontvangst registreren'));
    registration.addEventListener('toggle', () => {
      if (registration.open && !registration.querySelector('form')) registration.append(receiveForm(booking, suggestions));
    });
    body.append(registration, options);
    return entry;
  }
  for (const item of booking.items) {
    const row = document.createElement('div');
    row.className = 'workshop-item';
    row.append(element('h4', 'Label ' + item.label + ' · ' + (item.type === 'ski' ? 'Paar ski’s' : 'Snowboard')));
    row.append(element('p', [bookingStatusLabels[item.status], item.brand, item.color, item.notes].filter(Boolean).join(' · ')));
    const actions = document.createElement('div');
    actions.className = 'workshop-actions';
    for (const state of nextStates[item.status]) {
      actions.append(button(bookingStatusLabels[state], async () => {
        await request(api, { area: 'workbench', action: 'item-status', id: item.id, status: state });
        await refresh();
      }));
    }
    row.append(actions);
    body.append(row);
  }
  body.append(options);
  return entry;
}

function agenda(title, items) {
  const section = document.createElement('details');
  section.className = 'workshop-disclosure';
  const summary = element('summary', title);
  const count = element('span', items.length);
  count.className = 'workshop-badge';
  summary.append(count);
  section.append(summary);
  if (!items.length) {
    const message = element('p', 'Geen gepland.');
    message.className = 'workshop-disclosure-body';
    section.append(message);
    return section;
  }
  const list = document.createElement('ul');
  list.append(...items.map(item => element('li',
    displayDateTime.format(new Date(item.time)) + ' · ' + item.name + ' · SM-' + item.reference)));
  section.append(list);
  return section;
}

async function refresh() {
  const [data, stats] = await Promise.all([
    request(api, { action: 'search-queue', q: search.elements.q.value }),
    request(api + '?overview'),
  ]);
  if (document.querySelector('#workshop-admin').hidden) return;
  const expanded = new Set(Array.from(queue.querySelectorAll('details[data-booking][open]'), item => item.dataset.booking));
  const bookings = data.bookings.map(booking => {
    const item = renderBooking(booking, data.labels);
    item.open = expanded.has(booking.id);
    return item;
  });
  queue.replaceChildren(...(bookings.length ? bookings : [element('p', 'Geen open reservaties gevonden.')]));
  document.querySelector('#bench-count').textContent = data.unfinished + ' stuks · ' + data.unfinished * 30 + ' min';
  document.querySelector('[data-workshop-stat="queue"]').textContent = data.unfinished;
  document.querySelector('[data-workshop-stat="drop"]').textContent = stats.drop.length;
  document.querySelector('[data-workshop-stat="capacity"]').textContent = (stats.week.available - stats.week.used) / 2;
  overview.replaceChildren(agenda('Afleveringen vandaag', stats.drop), agenda('Afhalingen vandaag', stats.pickup));
  if (stats.week.late.length) {
    const warning = element('a', stats.week.late.length + ' reservatie(s) met risico op vertraging');
    warning.href = '#planning';
    warning.className = 'workshop-alert';
    overview.append(warning);
  }
}

search.onsubmit = event => { event.preventDefault(); void run(refresh); };
document.addEventListener('workshop:signed-in', () => { void run(refresh); });
document.addEventListener('workshop:view', event => {
  if (event.detail === 'overzicht' || event.detail === 'werkvoorraad') void run(refresh);
});

document.addEventListener('workshop:signed-out', () => {
  queue.replaceChildren();
  overview.replaceChildren();
  search.reset();
  feedback.textContent = '';
  document.querySelector('#bench-count').textContent = '';
});
