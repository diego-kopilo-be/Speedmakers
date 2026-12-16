import { slots } from './workshop.mjs';
import { dateFormatter, displayDateTime, request, timeFormatter } from './workshop-browser.mjs';

const api = '/api/workshop-admin';
const halfHour = 30 * 60 * 1000;
const selector = document.querySelector('#workshop-week');
const blockForm = document.querySelector('#planning-block-form');
const feedback = document.querySelector('#planning-message');
const blockFeedback = document.querySelector('#planning-block-message');
const range = document.querySelector('#planning-range');
const days = document.querySelector('#planning-days');
const calendar = document.querySelector('#planning-calendar');
const dayTitle = document.querySelector('#planning-day-title');
const absenceButton = document.querySelector('#planning-absence');
const periodButtons = [...document.querySelectorAll('[data-period]')];
const slotGrid = document.querySelector('#planning-slots');
const weekFormatter = new Intl.DateTimeFormat('nl-BE', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const shortDay = new Intl.DateTimeFormat('nl-BE', { weekday: 'short', timeZone: 'UTC' });
const fullDay = new Intl.DateTimeFormat('nl-BE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const periods = { early: [0, 16], morning: [16, 24], afternoon: [24, 34], evening: [34, 48] };
const pending = new Map();
let selectedDay = dateFormatter.format(new Date());
let period = 'evening';
let weekData = null;
let requestId = 0;
selector.elements.week.value = selectedDay;

function utcDay(date) {
  return new Date(date + 'T12:00:00Z');
}

function shiftDay(day, offset) {
  const next = new Date(day);
  next.setUTCDate(next.getUTCDate() + offset);
  return next;
}

function dateKey(day) {
  return day.toISOString().slice(0, 10);
}

function mondayOf(day) {
  return shiftDay(day, -((day.getUTCDay() + 6) % 7));
}

function clock(index) {
  return String(Math.floor(index / 2)).padStart(2, '0') + (index % 2 ? ':30' : ':00');
}

function item(text) {
  const result = document.createElement('li');
  result.textContent = text;
  return result;
}

function calendarButton(text, action) {
  const result = document.createElement('button');
  result.type = 'button';
  result.textContent = text;
  result.onclick = action;
  return result;
}

function blockMap(sessions) {
  const map = new Map();
  for (const session of sessions) {
    for (let at = Date.parse(session.start_at); at + halfHour <= Date.parse(session.end_at); at += halfHour) {
      const date = dateFormatter.format(at);
      if (!map.has(date)) map.set(date, new Set());
      map.get(date).add(timeFormatter.format(at));
    }
  }
  for (const [key, active] of pending) {
    const [date, time] = key.split('/');
    if (!time) continue;
    if (!map.has(date)) map.set(date, new Set());
    if (active) map.get(date).add(time);
    else map.get(date).delete(time);
  }
  return map;
}

function renderCalendar() {
  const date = utcDay(selectedDay);
  const first = mondayOf(date);
  const known = weekData?.start === dateKey(first);
  const absences = new Set(known ? weekData.data.absences : []);
  for (const [key, active] of pending) {
    if (key.includes('/')) continue;
    if (active) absences.add(key);
    else absences.delete(key);
  }
  const map = blockMap(known ? weekData.data.sessions : []);
  const focusedTime = document.activeElement?.dataset.start;
  const focusedDay = document.activeElement?.dataset.day;

  range.textContent = weekFormatter.formatRange(first, shiftDay(first, 6));
  days.replaceChildren(...Array.from({ length: 7 }, (_, index) => {
    const day = shiftDay(first, index);
    const key = dateKey(day);
    const unavailable = absences.has(key);
    const count = map.get(key)?.size || 0;
    const label = shortDay.format(day).replace('.', '') + ' ' + day.getUTCDate();
    const button = calendarButton(label, () => {
      selectedDay = key;
      selector.elements.week.value = key;
      renderCalendar();
    });
    button.style.setProperty('--day-type', unavailable ? 'var(--status-cancelled)' : 'var(--status-received)');
    button.dataset.day = key;
    button.className = 'secondary';
    button.setAttribute('aria-pressed', String(key === selectedDay));
    if (unavailable || count) {
      button.classList.add('workshop-calendar-marked');
      const detail = document.createElement('small');
      detail.textContent = unavailable ? 'Afwezig' : (count / 2).toLocaleString('nl-BE') + ' u';
      button.append(detail);
    }
    return button;
  }));
  if (focusedDay) days.querySelector('[data-day="' + focusedDay + '"]')?.focus({ preventScroll: true });

  calendar.hidden = !known;
  if (!known) return;
  const absent = absences.has(selectedDay);
  const active = map.get(selectedDay) || new Set();
  dayTitle.textContent = fullDay.format(date);
  absenceButton.setAttribute('aria-pressed', String(absent));
  absenceButton.textContent = absent ? 'Afwezig opheffen' : 'Afwezig';
  absenceButton.disabled = pending.has(selectedDay) || [...pending.keys()].some(key => key.startsWith(selectedDay + '/'));
  document.querySelector('#planning-absent-note').hidden = !absent;
  const conflicts = (weekData.data.absence_conflicts || []).filter(booking => booking.date === selectedDay);
  const conflictList = document.querySelector('#planning-absence-conflicts');
  conflictList.hidden = !absent || !conflicts.length;
  conflictList.replaceChildren(...conflicts.map(booking => item(
    'Afspraak te verplaatsen: SM-' + booking.reference + (booking.kind === 'drop' ? ' · afleveren' : ' · afhalen')
  )));
  for (const button of periodButtons) button.setAttribute('aria-pressed', String(button.dataset.period === period));
  const [start, end] = periods[period];
  slotGrid.replaceChildren(...Array.from({ length: end - start }, (_, offset) => {
    const time = clock(start + offset);
    const button = calendarButton(time, () => void saveCalendar(selectedDay, time, !active.has(time)));
    button.dataset.start = time;
    button.setAttribute('aria-label', time);
    button.className = 'secondary';
    button.setAttribute('aria-pressed', String(active.has(time)));
    button.disabled = absent || pending.has(selectedDay + '/' + time);
    return button;
  }));
  if (focusedTime) slotGrid.querySelector('[data-start="' + focusedTime + '"]')?.focus({ preventScroll: true });
}

async function showWeek() {
  const first = dateKey(mondayOf(utcDay(selectedDay)));
  const current = ++requestId;
  renderCalendar();
  const data = await request(api + '?week=' + encodeURIComponent(first));
  if (current !== requestId || document.querySelector('#workshop-admin').hidden) return;
  weekData = { start: first, data };
  document.querySelector('#planning-summary').textContent =
    data.total + ' blokken · ' + data.used / 2 + ' u gepland · ' + (data.available - data.used) / 2 + ' u vrij';
  document.querySelector('#planning-late').replaceChildren(...data.late.map(entry =>
    item('Risico op vertraging · SM-' + entry.reference + ' · ' + entry.due.split('-').reverse().join('/'))
  ));
  const blocked = document.querySelector('#planning-blocks');
  blocked.replaceChildren(...(data.blocked.length ? data.blocked.map(time =>
    item(displayDateTime.format(new Date(time)))
  ) : [item('Geen tijdsloten geblokkeerd in deze week.')]));
  document.querySelector('#planning-block-count').textContent = data.blocked.length;
  renderCalendar();
}

async function run(work, message = feedback) {
  message.textContent = '';
  try {
    await work();
  } catch (error) {
    message.textContent = error.message || 'Planning tijdelijk niet beschikbaar.';
  }
}

async function saveCalendar(date, time, enabled) {
  const key = time ? date + '/' + time : date;
  if (pending.has(key)) return;
  await run(async () => {
    pending.set(key, enabled);
    renderCalendar();
    try {
      await request(api, {
        area: 'planning', action: time ? 'calendar-slot' : 'calendar-absence', date, start: time, enabled,
      });
      await showWeek();
    } finally {
      pending.delete(key);
      renderCalendar();
    }
  });
}

function chooseDay(date) {
  selectedDay = date;
  selector.elements.week.value = date;
  void run(showWeek);
}

selector.onsubmit = event => {
  event.preventDefault();
  chooseDay(selector.elements.week.value);
  selector.closest('details').open = false;
};
for (const button of document.querySelectorAll('[data-week-step]')) {
  button.onclick = () => chooseDay(dateKey(shiftDay(utcDay(selectedDay), Number(button.dataset.weekStep) * 7)));
}
for (const button of periodButtons) {
  button.onclick = () => {
    period = button.dataset.period;
    renderCalendar();
  };
}
absenceButton.onclick = () => void saveCalendar(selectedDay, null, absenceButton.getAttribute('aria-pressed') !== 'true');

blockForm.elements.date.onchange = event => {
  const choices = slots(event.currentTarget.value);
  blockForm.elements.start.replaceChildren(new Option('Kies een tijdslot', ''),
    ...choices.map(slot => new Option(slot.start + ' – ' + slot.end, slot.start)));
};
blockForm.onsubmit = event => {
  event.preventDefault();
  void run(async () => {
    const values = Object.fromEntries(new FormData(blockForm));
    await request(api, { ...values, area: 'planning', action: 'slot-' + event.submitter.value });
    selectedDay = values.date;
    selector.elements.week.value = selectedDay;
    await showWeek();
    blockForm.closest('details').open = false;
    blockFeedback.textContent = 'Tijdslot bijgewerkt.';
  }, blockFeedback);
};
document.querySelector('#planning-template').onsubmit = event => {
  event.preventDefault();
  void run(async () => {
    const values = Object.fromEntries(new FormData(event.target));
    await request(api, { ...values, area: 'planning', action: 'week-template', date: selectedDay });
    await showWeek();
    event.target.closest('details').open = false;
    feedback.textContent = 'Standaardweek opgeslagen.';
  });
};
document.addEventListener('workshop:signed-in', () => { void run(showWeek); });
document.addEventListener('workshop:signed-out', () => {
  requestId++;
  weekData = null;
  pending.clear();
  document.querySelector('#planning-absence-conflicts').replaceChildren();
  document.querySelector('#planning-late').replaceChildren();
  document.querySelector('#planning-blocks').replaceChildren();
});
