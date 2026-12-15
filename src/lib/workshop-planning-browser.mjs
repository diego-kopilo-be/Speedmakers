import { slots } from './workshop.mjs';
import { dateFormatter, displayDateTime, request, timeFormatter } from './workshop-browser.mjs';

const api = '/api/workshop-admin';
const selector = document.querySelector('#workshop-week');
const sessionForm = document.querySelector('#planning-session-form');
const blockForm = document.querySelector('#planning-block-form');
const feedback = document.querySelector('#planning-message');
const dateField = selector.elements.namedItem('week');
const sessions = document.querySelector('#planning-sessions');
let sessionId = null;
dateField.value = dateFormatter.format(new Date());

async function run(work) {
  feedback.textContent = '';
  try {
    await work();
  } catch (error) {
    feedback.textContent = error.message || 'Planning tijdelijk niet beschikbaar.';
  }
}

function listItem(text) {
  const entry = document.createElement('li');
  entry.textContent = text;
  return entry;
}

function renderSession(session) {
  const row = document.createElement('div');
  row.className = 'workshop-card workshop-actions';
  const label = document.createElement('span');
  label.textContent = displayDateTime.format(new Date(session.start_at)) + ' – ' + timeFormatter.format(new Date(session.end_at));
  const edit = document.createElement('button');
  edit.type = 'button';
  edit.textContent = 'Wijzigen';
  edit.onclick = () => {
    sessionId = session.id;
    sessionForm.elements.namedItem('date').value = dateFormatter.format(new Date(session.start_at));
    sessionForm.elements.namedItem('start').value = timeFormatter.format(new Date(session.start_at));
    sessionForm.elements.namedItem('end').value = timeFormatter.format(new Date(session.end_at));
    sessionForm.scrollIntoView();
  };
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'secondary';
  remove.textContent = 'Verwijderen';
  remove.onclick = () => run(async () => {
    if (!confirm('Dit onderhoudsmoment verwijderen?')) return;
    await request(api, { area: 'planning', action: 'session-delete', id: session.id });
    await showWeek();
  });
  row.append(label, edit, remove);
  return row;
}

async function showWeek() {
  const data = await request(api + '?week=' + encodeURIComponent(dateField.value));
  document.querySelector('#planning-summary').textContent =
    'Ingesteld ' + data.total / 2 + ' u · gepland ' + data.used / 2 + ' u · vrij ' + (data.available - data.used) / 2 + ' u';
  document.querySelector('#planning-late').replaceChildren(...data.late.map(item =>
    listItem('Risico op vertraging · SM-' + item.reference + ' · ' + item.due.split('-').reverse().join('/'))
  ));
  sessions.replaceChildren(...data.sessions.map(renderSession));
  document.querySelector('#planning-blocks').replaceChildren(...data.blocked.map(time =>
    listItem('Geblokkeerd · ' + displayDateTime.format(new Date(time)))
  ));
}

selector.onsubmit = event => { event.preventDefault(); void run(showWeek); };
sessionForm.onsubmit = event => {
  event.preventDefault();
  void run(async () => {
    const values = Object.fromEntries(new FormData(sessionForm));
    await request(api, { ...values, area: 'planning', action: sessionId ? 'session-update' : 'session-add', id: sessionId });
    dateField.value = values.date;
    sessionId = null;
    sessionForm.reset();
    await showWeek();
    feedback.textContent = 'Onderhoudsmoment opgeslagen.';
  });
};

blockForm.elements.namedItem('date').onchange = event => {
  const choices = slots(event.currentTarget.value);
  blockForm.elements.namedItem('start').replaceChildren(new Option('Volledige dag', ''),
    ...choices.map(slot => new Option(slot.start + ' – ' + slot.end, slot.start)));
};
blockForm.onsubmit = event => {
  event.preventDefault();
  void run(async () => {
    const values = Object.fromEntries(new FormData(blockForm));
    const action = (values.start ? 'slot-' : 'day-') + event.submitter.value;
    await request(api, { ...values, area: 'planning', action });
    dateField.value = values.date;
    await showWeek();
    feedback.textContent = 'Beschikbaarheid bijgewerkt.';
  });
};
document.querySelector('#planning-template').onsubmit = event => {
  event.preventDefault();
  void run(async () => {
    const values = Object.fromEntries(new FormData(event.target));
    await request(api, { ...values, area: 'planning', action: 'week-template', date: dateField.value });
    await showWeek();
    feedback.textContent = 'De drie onderhoudsmomenten zijn opgeslagen.';
  });
};
document.addEventListener('workshop:signed-in', () => { void run(showWeek); });
