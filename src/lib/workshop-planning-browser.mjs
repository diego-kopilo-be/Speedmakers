import { slots } from './workshop.mjs';
import { dateFormatter, displayDateTime, request, timeFormatter } from './workshop-browser.mjs';

const api = '/api/workshop-admin';
const selector = document.querySelector('#workshop-week');
const sessionForm = document.querySelector('#planning-session-form');
const blockForm = document.querySelector('#planning-block-form');
const feedback = document.querySelector('#planning-message');
const dateField = selector.elements.namedItem('week');
const sessions = document.querySelector('#planning-sessions');
const sessionEditor = document.querySelector('#planning-session-editor');
const blockFeedback = document.querySelector('#planning-block-message');
const range = document.querySelector('#planning-range');
const weekFormatter = new Intl.DateTimeFormat('nl-BE', { day: 'numeric', month: 'short', timeZone: 'UTC' });
let sessionId = null;
dateField.value = dateFormatter.format(new Date());

async function run(work, message = feedback) {
  message.textContent = '';
  try {
    await work();
  } catch (error) {
    message.textContent = error.message || 'Planning tijdelijk niet beschikbaar.';
  }
}

function listItem(text) {
  const entry = document.createElement('li');
  entry.textContent = text;
  return entry;
}

function renderSession(session) {
  const row = document.createElement('div');
  row.className = 'workshop-session';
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
    sessionEditor.open = true;
    sessionForm.elements.namedItem('date').focus();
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
  const options = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = 'Opties';
  const actions = document.createElement('div');
  actions.className = 'workshop-actions';
  actions.append(edit, remove);
  options.append(summary, actions);
  row.append(label, options);
  return row;
}

async function showWeek() {
  const selected = dateField.value;
  const first = new Date(selected + 'T12:00:00Z');
  first.setUTCDate(first.getUTCDate() - (first.getUTCDay() + 6) % 7);
  const last = new Date(first);
  last.setUTCDate(last.getUTCDate() + 6);
  range.textContent = weekFormatter.formatRange(first, last);
  const data = await request(api + '?week=' + encodeURIComponent(selected));
  if (dateField.value !== selected || document.querySelector('#workshop-admin').hidden) return;
  document.querySelector('#planning-summary').textContent =
    data.used / 2 + ' u gepland · ' + (data.available - data.used) / 2 + ' u vrij';
  document.querySelector('#planning-late').replaceChildren(...data.late.map(item =>
    listItem('Risico op vertraging · SM-' + item.reference + ' · ' + item.due.split('-').reverse().join('/'))
  ));
  sessions.replaceChildren(...data.sessions.map(renderSession));
  const blocked = document.querySelector('#planning-blocks');
  blocked.replaceChildren(...(data.blocked.length ? data.blocked.map(time =>
    listItem(displayDateTime.format(new Date(time)))
  ) : [listItem('Geen momenten geblokkeerd.')]));
  document.querySelector('#planning-block-count').textContent = data.blocked.length;
}

selector.onsubmit = event => {
  event.preventDefault();
  void run(async () => {
    await showWeek();
    selector.closest('details').open = false;
  });
};
for (const button of document.querySelectorAll('[data-week-step]')) {
  button.onclick = () => {
    const date = new Date(dateField.value + 'T12:00:00Z');
    date.setUTCDate(date.getUTCDate() + Number(button.dataset.weekStep) * 7);
    dateField.value = date.toISOString().slice(0, 10);
    void run(showWeek);
  };
}
document.querySelector('#planning-session-reset').onclick = () => {
  sessionId = null;
  sessionForm.reset();
  sessionEditor.open = false;
};
sessionForm.onsubmit = event => {
  event.preventDefault();
  void run(async () => {
    const values = Object.fromEntries(new FormData(sessionForm));
    await request(api, { ...values, area: 'planning', action: sessionId ? 'session-update' : 'session-add', id: sessionId });
    dateField.value = values.date;
    sessionId = null;
    sessionForm.reset();
    sessionEditor.open = false;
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
    blockForm.closest('details').open = false;
    blockFeedback.textContent = 'Beschikbaarheid bijgewerkt.';
  }, blockFeedback);
};
document.querySelector('#planning-template').onsubmit = event => {
  event.preventDefault();
  void run(async () => {
    const values = Object.fromEntries(new FormData(event.target));
    await request(api, { ...values, area: 'planning', action: 'week-template', date: dateField.value });
    await showWeek();
    event.target.closest('details').open = false;
    feedback.textContent = 'Standaardweek opgeslagen.';
  });
};
document.addEventListener('workshop:signed-in', () => { void run(showWeek); });
