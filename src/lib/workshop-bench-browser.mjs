import { bookingContactDetails, bookingInternalNote, bookingStatusLabels, displayDateTime, pickupContactActions, pickupEditor, request } from './workshop-browser.mjs';

const api = '/api/workshop-admin';
const queue = document.querySelector('#bench-list');
const search = document.querySelector('#bench-search');
const feedback = document.querySelector('#bench-message');
const overview = document.querySelector('#workshop-overview');
const planningWork = document.querySelector('#planning-work');
const stageLinks = [...document.querySelectorAll('#werkvoorraad [data-stage]')];
let refreshId = 0;

function stage() {
  const match = stageLinks.find(link => link.hash === location.hash);
  for (const link of stageLinks) link.setAttribute('aria-current', String(link === (match || stageLinks[0])));
  return match?.dataset.stage || 'all';
}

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

const nextStatus = { received: 'working', working: 'ready', ready: 'collected' };

function renderBooking(booking, suggestions) {
  const entry = document.createElement('details');
  entry.className = 'workshop-disclosure workshop-record';
  entry.dataset.booking = booking.id;
  const summary = document.createElement('summary');
  const title = document.createElement('span');
  title.className = 'workshop-record-title';
  title.append(element('strong', booking.name), element('small',
    'SM-' + booking.reference_number + ' · ' + (booking.skis + booking.snowboards) + ' stuks'));
  if (booking.status === 'ready' && booking.pickup_at) {
    title.append(element('small', 'Afhalen · ' + displayDateTime.format(new Date(booking.pickup_at))));
  }
  const badge = element('span', booking.status === 'planned' ? 'Te ontvangen' : bookingStatusLabels[booking.status]);
  badge.className = 'workshop-badge';
  badge.dataset.status = booking.status;
  summary.append(title, badge);
  const body = document.createElement('div');
  body.className = 'workshop-disclosure-body';
  body.append(element('p', 'Gewenst ' + booking.due_date.split('-').reverse().join('/')));
  if (booking.notes) body.append(element('p', booking.notes));
  body.append(bookingContactDetails(booking), bookingInternalNote(booking));
  const options = document.createElement('details');
  options.append(element('summary', 'Meer opties'), button(booking.priority ? 'Prioriteit verwijderen' : 'Voorrang geven', async () => {
    await request(api, { area: 'planning', action: 'priority', id: booking.id, priority: booking.priority ? 0 : 1 });
    await refresh();
  }));
  entry.append(summary, body);
  if (booking.status === 'planned') {
    const registration = document.createElement('details');
    registration.append(element('summary', 'Ontvangen'));
    registration.addEventListener('toggle', () => {
      if (registration.open && !registration.querySelector('form')) registration.append(receiveForm(booking, suggestions));
    });
    body.append(registration, options);
    return entry;
  }
  for (const item of booking.items) {
    const state = nextStatus[item.status];
    if (!state) continue;
    const row = document.createElement('div');
    row.className = 'workshop-item';
    row.append(element('h4', 'Label ' + item.label + ' · ' + (item.type === 'ski' ? 'Paar ski’s' : 'Snowboard')));
    const badge = element('span', bookingStatusLabels[item.status]);
    badge.className = 'workshop-badge';
    badge.dataset.status = item.status;
    row.append(badge);
    const metadata = [item.brand, item.color, item.notes].filter(Boolean);
    if (metadata.length) row.append(element('p', metadata.join(' · ')));
    const actions = document.createElement('div');
    actions.className = 'workshop-actions';
    const action = button(bookingStatusLabels[state], async () => {
      await request(api, { area: 'workbench', action: 'item-status', id: item.id, status: state });
      await refresh();
      feedback.textContent = 'Label ' + item.label + ' · ' + bookingStatusLabels[state];
    });
    action.className = 'workshop-status-action';
    action.dataset.status = state;
    actions.append(action);
    row.append(actions);
    body.append(row);
  }
  if (booking.status === 'ready') {
    body.append(pickupEditor(booking, async () => {
      await refresh();
      feedback.textContent = 'Afhaling ingepland.';
    }));
    const contacts = element('div');
    contacts.className = 'workshop-actions';
    contacts.append(...pickupContactActions(booking, message => { feedback.textContent = message; }));
    if (contacts.childElementCount) body.append(contacts);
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

function statusLink(title, count, hash, status, unit) {
  const link = element('a');
  link.href = hash;
  link.className = 'workshop-flow-link';
  link.dataset.status = status;
  link.addEventListener('click', () => search.reset());
  const total = element('span', count + ' ' + unit);
  total.className = 'workshop-badge';
  link.append(element('strong', title), total);
  return link;
}

function renderPlanning(bookings) {
  planningWork.replaceChildren(element('h3', 'Binnengebracht'));
  if (!bookings.length) {
    planningWork.append(element('p', 'Geen onderhoud te plannen.'));
    return;
  }
  for (const booking of bookings) {
    const link = element('a');
    link.className = 'workshop-flow-link';
    link.href = '#werkvoorraad';
    const title = element('span', 'SM-' + booking.reference_number + ' · ' + booking.name);
    const badge = element('span', booking.status === 'received' ? 'Te starten' : 'In onderhoud');
    badge.className = 'workshop-badge';
    badge.dataset.status = booking.status;
    link.append(title, badge);
    link.addEventListener('click', () => {
      search.elements.q.value = 'SM-' + booking.reference_number;
    });
    planningWork.append(link);
  }
  const link = element('a', 'Volledige werkvoorraad →');
  link.className = 'workshop-back';
  link.href = '#werkvoorraad';
  link.addEventListener('click', () => { search.reset(); });
  planningWork.append(link);
}

async function refresh() {
  const current = ++refreshId;
  const viewStage = stage();
  const [data, stats] = await Promise.all([
    request(api, { action: 'search-queue', q: search.elements.q.value, stage: viewStage }),
    request(api + '?overview'),
  ]);
  if (current !== refreshId || document.querySelector('#workshop-admin').hidden) return;
  const expanded = new Set(Array.from(queue.querySelectorAll('details[data-booking][open]'), item => item.dataset.booking));
  const bookings = data.bookings.map(booking => {
    const item = renderBooking(booking, data.labels);
    item.open = expanded.has(booking.id);
    return item;
  });
  queue.replaceChildren(...(bookings.length ? bookings : [element('p', 'Geen open reservaties gevonden.')]));
  const statusCounts = { received: stats.received, working: stats.working, ready: stats.ready_pickups };
  const total = statusCounts[viewStage] ?? data.unfinished;
  document.querySelector('#bench-count').textContent = viewStage === 'ready'
    ? total + ' reservatie(s)'
    : total + ' stuks' + (viewStage === 'all' ? ' · ' + total * 30 + ' min open werk' : '');
  document.querySelector('[data-workshop-stat="queue"]').textContent = data.unfinished;
  document.querySelector('[data-workshop-stat="planned"]').textContent = stats.planned;
  document.querySelector('[data-workshop-stat="capacity"]').textContent = (stats.week.available - stats.week.used) / 2;
  const openAgenda = Array.from(overview.querySelectorAll('details'), entry => entry.open);
  const dropToday = agenda('Afleveringen vandaag', stats.drop);
  const pickupToday = agenda('Afhalingen vandaag', stats.pickup);
  dropToday.open = Boolean(openAgenda[0]);
  pickupToday.open = Boolean(openAgenda[1]);
  overview.replaceChildren(
    dropToday,
    pickupToday,
    statusLink('Afhalen gepland', stats.scheduled_pickups, '#afhalen-gepland', 'ready', 'reservatie(s)'),
    statusLink('Te starten', stats.received, '#te-starten', 'received', 'stuks'),
    statusLink('In onderhoud', stats.working, '#in-onderhoud', 'working', 'stuks'),
    statusLink('Klaar en nog af te halen', stats.ready_pickups, '#klaar-voor-afhaling', 'ready', 'reservatie(s)'),
  );
  renderPlanning(stats.next_work);
  if (stats.week.late.length) {
    const warning = element('a', stats.week.late.length + ' reservatie(s) met risico op vertraging');
    warning.href = '#planning';
    warning.className = 'workshop-alert';
    overview.append(warning);
  }
}

search.onsubmit = event => { event.preventDefault(); void run(refresh); };
document.addEventListener('workshop:signed-in', () => { void run(refresh); });
document.addEventListener('workshop:refresh-appointments', () => {
  const dashboard = document.querySelector('#overzicht');
  const workbench = document.querySelector('#werkvoorraad');
  if ((!dashboard.hidden && !overview.contains(document.activeElement)) ||
      (!workbench.hidden && !queue.contains(document.activeElement) && !queue.querySelector('details[open] form'))) {
    void run(refresh);
  }
});
document.addEventListener('workshop:view', event => {
  if (['overzicht', 'werkvoorraad', 'planning'].includes(event.detail)) void run(refresh);
});

document.querySelector('.workshop-tile[href="#werkvoorraad"]').addEventListener('click', () => search.reset());
for (const link of stageLinks) link.addEventListener('click', () => {
  search.reset();
  if (link.hash === location.hash) void run(refresh);
});
document.addEventListener('workshop:signed-out', () => {
  refreshId++;
  queue.replaceChildren();
  overview.replaceChildren();
  planningWork.replaceChildren();
  search.reset();
  feedback.textContent = '';
  document.querySelector('#bench-count').textContent = '';
});
