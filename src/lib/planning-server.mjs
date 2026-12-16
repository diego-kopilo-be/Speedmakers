import { brusselsTime, uuidPattern } from './booking-server.mjs';
import { slots } from './workshop.mjs';
import { rpc, WorkshopError } from './workshop-server.mjs';

function mondayOf(date) {
  if (!slots(date).length) throw new WorkshopError(422, 'Kies een geldige week.');
  const monday = new Date(date + 'T12:00:00Z');
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  return monday;
}

export function readWeek(date, config) {
  return rpc('workshop_week', { p_start: mondayOf(date).toISOString().slice(0, 10) }, config);
}

export function changePlanning(input, config) {
  const { action, date, start, end, id, priority } = input;
  const validDay = slots(date).length > 0;
  let fields;
  if (action === 'calendar-slot' || action === 'calendar-absence') {
    const isSlot = action === 'calendar-slot';
    const slot = isSlot && validDay && /^([01]\d|2[0-3]):(00|30)$/.test(start) ? brusselsTime(date, start) : null;
    if (!validDay || typeof input.enabled !== 'boolean' || (isSlot && !slot)) {
      throw new WorkshopError(422, 'Kies een geldige datum en een halfuur.');
    }
    if (isSlot) return rpc('workshop_set_handover', { p_day: date, p_start: start, p_enabled: input.enabled }, config);
    return rpc('workshop_set_calendar', { p_date: date, p_slot: null, p_enabled: input.enabled }, config);
  }
  if (action === 'week-template') {
    const monday = mondayOf(date);
    const weekendHours = input.pattern === 'exceptional' ? 5 : 4;
    const weekdays = [Number(input.weekday), 5, 6];
    const starts = [input.evening, input.saturday, input.sunday];
    if (!Number.isInteger(weekdays[0]) || weekdays[0] < 0 || weekdays[0] > 4 ||
      !['normal', 'exceptional'].includes(input.pattern) || !starts.every(time => /^\d{2}:(00|30)$/.test(time))) {
      throw new WorkshopError(422, 'Kies geldige starturen voor de drie onderhoudsmomenten.');
    }
    const sessions = weekdays.map((weekday, index) => {
      const sessionDay = new Date(+monday + weekday * 86400000).toISOString().slice(0, 10);
      const duration = index === 0 ? 3 : weekendHours;
      const start = brusselsTime(sessionDay, starts[index]);
      if (!start || Number(starts[index].slice(0, 2)) + duration >= 24) {
        throw new WorkshopError(422, 'Kies een vroeger startuur.');
      }
      return { start, end: new Date(+start + duration * 3600000) };
    });
    fields = { sessions };
  } else if (['session-add', 'session-update'].includes(action) && validDay &&
      /^\d{2}:(00|30)$/.test(start) && /^\d{2}:(00|30)$/.test(end) &&
      (action === 'session-add' || uuidPattern.test(id))) {
    fields = { start: brusselsTime(date, start), end: brusselsTime(date, end), id };
  } else if (['slot-block', 'slot-unblock'].includes(action) && slots(date).some(slot => slot.start === start)) {
    fields = { start: brusselsTime(date, start) };
  } else if (['day-block', 'day-unblock'].includes(action) && validDay) {
    fields = { date };
  } else if (action === 'session-delete' && uuidPattern.test(id)) {
    fields = { id };
  } else if (action === 'priority' && uuidPattern.test(id) && [0, 1].includes(priority)) {
    fields = { id, priority };
  } else {
    throw new WorkshopError(422, 'Controleer de datum, uren en gekozen actie.');
  }
  return rpc('workshop_manage_planning', { p_action: action, p_input: fields }, config);
}
