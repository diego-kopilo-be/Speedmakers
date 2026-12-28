import {
  bindDropSlots, bookingContactDetails, bookingInternalNote, bookingStatusLabels, dateFormatter, displayDateTime, pickupContactActions, pickupEditor, request, reservationInput, timeFormatter, whatsAppUrl,
} from './workshop-browser.mjs';

const api = '/api/workshop-admin';
const status = document.querySelector('#admin-status');
const login = document.querySelector('#workshop-login');
const panel = document.querySelector('#workshop-admin');
const search = document.querySelector('#booking-search');
const editor = document.querySelector('#booking-editor');
const form = document.querySelector('#admin-booking');
const prev = document.querySelector('#booking-prev');
const next = document.querySelector('#booking-next');
const results = document.querySelector('#booking-results');
const populate = bindDropSlots(form);
const logout = document.querySelector('#workshop-logout');
const back = document.querySelector('#workshop-back');
const views = [...panel.querySelectorAll('[data-workshop-view]')];

function setBookingView(filter) {
  search.elements.status.value = filter;
  document.querySelector('#booking-filter-label').textContent = search.elements.status.selectedOptions[0].textContent;
  const pickup = filter === 'pickup-scheduled';
  document.querySelector('#booking-view-title').textContent = pickup ? 'Afhalen gepland' : 'Reservaties';
  document.querySelector('#bookings-drop-link').setAttribute('aria-current', String(filter === 'planned'));
  document.querySelector('#bookings-pickup-link').setAttribute('aria-current', String(pickup));
  document.querySelector('#booking-new').hidden = pickup;
}

function showView(focus = false, notify = false) {
  const stage = [...document.querySelectorAll('#werkvoorraad [data-stage]')].some(link => link.hash === location.hash);
  const view = views.find(section => '#' + section.id === location.hash) ||
    (location.hash === '#afhalen-gepland' ? document.querySelector('#reservaties') :
      stage ? document.querySelector('#werkvoorraad') :
      location.hash === '#verzendingen' ? document.querySelector('#instellingen') : views[0]);
  for (const section of views) section.hidden = section !== view;
  back.hidden = view.id === 'overzicht';
  if (notify && view.id === 'reservaties') {
    search.reset();
    setBookingView(location.hash === '#afhalen-gepland' ? 'pickup-scheduled' : 'planned');
    page = 1;
    editor.open = false;
  }
  if (location.hash === '#verzendingen') document.querySelector('#verzendingen').open = true;
  if (focus && !panel.hidden) {
    view.querySelector('h2').focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  if (notify && !panel.hidden) document.dispatchEvent(new CustomEvent('workshop:view', { detail: view.id }));
}

window.addEventListener('hashchange', () => showView(true, true));
for (const link of document.querySelectorAll('#bookings-drop-link, #bookings-pickup-link')) {
  link.addEventListener('click', event => {
    if (link.hash !== location.hash) return;
    event.preventDefault();
    showView(true, true);
  });
}
let page = 1;
let editing = null;
let requestId = crypto.randomUUID();

function report(message = '') {
  status.textContent = message;
}

function handleError(error) {
  if (error.status === 401) {
    panel.hidden = true;
    logout.hidden = true;
    results.replaceChildren();
    document.dispatchEvent(new Event('workshop:signed-out'));
    resetEditor();
    login.hidden = false;
  }
  report(error.message || 'Probeer het later opnieuw.');
}

function action(label, run) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      await run();
    } catch (error) {
      handleError(error);
    } finally {
      button.disabled = false;
    }
  });
  return button;
}

function renderBooking(booking) {
  const card = document.createElement('details');
  card.dataset.booking = booking.id;
  card.className = 'workshop-disclosure workshop-record';
  const summary = document.createElement('summary');
  const title = document.createElement('span');
  title.className = 'workshop-record-title';
  const name = document.createElement('strong');
  name.textContent = booking.name;
  const reference = document.createElement('small');
  reference.textContent = 'SM-' + booking.reference_number;
  title.append(name, reference);
  if (booking.status === 'ready' && booking.pickup_at) {
    const appointment = document.createElement('small');
    appointment.textContent = 'Afhalen · ' + displayDateTime.format(new Date(booking.pickup_at));
    title.append(appointment);
  }
  const badge = document.createElement('span');
  badge.className = 'workshop-badge';
  badge.dataset.status = booking.status;
  badge.textContent = bookingStatusLabels[booking.status];
  summary.append(title, badge);
  const body = document.createElement('div');
  body.className = 'workshop-disclosure-body';
  const details = document.createElement('p');
  details.textContent = [
    displayDateTime.format(new Date(booking.drop_at)),
    'gewenst ' + booking.due_date.split('-').reverse().join('/'),
    booking.skis + ' paar ski’s, ' + booking.snowboards + ' snowboards',
  ].join(' · ');
  body.append(details, bookingContactDetails(booking), bookingInternalNote(booking));
  if (booking.collected_items?.length) {
    const list = document.createElement('ul');
    list.className = 'workshop-collected-items';
    for (const material of booking.collected_items) {
      const entry = document.createElement('li');
      entry.textContent = 'Label ' + material.label + ' · ' + (material.type === 'ski' ? 'Paar ski’s' : 'Snowboard') + ' · Afgehaald';
      list.append(entry);
    }
    body.append(list);
  }
  if (booking.notes) {
    const notes = document.createElement('p');
    notes.textContent = booking.notes;
    body.append(notes);
  }
  const actions = document.createElement('div');
  actions.className = 'workshop-actions';
  if (!['collected', 'cancelled'].includes(booking.status)) {
    actions.append(action('Wijzigen', () => editBooking(booking)));
  }
  if (booking.status === 'planned') {
    actions.append(action('Annuleren', async () => {
      if (!confirm('Reservatie SM-' + booking.reference_number + ' annuleren?')) return;
      await request(api, { action: 'cancel', id: booking.id });
      await loadBookings();
      report('Reservatie geannuleerd.');
    }));
  }
  if (booking.status === 'ready') {
    body.append(pickupEditor(booking, async () => {
      await loadBookings();
      report('Afhaling ingepland.');
    }));
    actions.append(...pickupContactActions(booking, report));
  }
  if (booking.phone) {
    const url = booking.status === 'ready' ? null : whatsAppUrl(booking.phone,
      'Dag ' + booking.name + ', even een bericht over je Speedmakers-reservatie SM-' + booking.reference_number + '.');
    if (url) {
      const link = document.createElement('a');
      link.href = url;
      link.rel = 'noopener noreferrer';
      link.target = '_blank';
      link.textContent = 'WhatsApp';
      actions.append(link);
    }
    actions.append(action('Statuslink intrekken', async () => {
      if (!confirm('De persoonlijke statuslink van SM-' + booking.reference_number + ' intrekken?')) return;
      await request(api, { area: 'communications', action: 'revoke', id: booking.id });
      await loadBookings();
      report('Statuslink ingetrokken.');
    }));
  }
  if (booking.phone && ['collected', 'cancelled'].includes(booking.status)) {
    actions.append(action('Anonimiseren', async () => {
      if (!confirm('De persoonsgegevens van SM-' + booking.reference_number + ' definitief verwijderen?')) return;
      await request(api, { area: 'communications', action: 'anonymize', id: booking.id });
      await loadBookings();
      report('Persoonsgegevens verwijderd.');
    }));
  }
  body.append(actions);
  card.append(summary, body);
  return card;
}

let bookingListRequest = 0;
async function loadBookings() {
  const current = ++bookingListRequest;
  const result = await request(api, { ...Object.fromEntries(new FormData(search)), action: 'search-bookings', page });
  if (current !== bookingListRequest) return;
  const expanded = new Set([...results.querySelectorAll('details[data-booking][open]')].map(card => card.dataset.booking));
  const items = result.bookings.map(booking => {
    const card = renderBooking(booking);
    card.open = expanded.has(booking.id);
    return card;
  });
  if (!items.length) {
    const empty = document.createElement('p');
    empty.textContent = 'Geen reservaties gevonden.';
    items.push(empty);
  }
  results.replaceChildren(...items);
  document.querySelector('#booking-page').textContent = 'Pagina ' + page;
  prev.disabled = page === 1;
  next.disabled = !result.hasNext;
  document.querySelector('#booking-pagination').hidden = page === 1 && !result.hasNext;
}

function editBooking(booking) {
  editing = booking.id;
  const drop = new Date(booking.drop_at);
  const values = {
    name: booking.name, email: booking.email, phone: booking.phone, address: booking.address,
    skis: booking.skis, snowboards: booking.snowboards, notes: booking.notes,
    dropDate: dateFormatter.format(drop), dueDate: booking.due_date,
  };
  for (const [field, value] of Object.entries(values)) form.elements.namedItem(field).value = value ?? '';
  void populate(timeFormatter.format(drop));
  document.querySelector('#booking-editor-title').textContent = 'Reservatie SM-' + booking.reference_number;
  const extra = form.querySelector('details');
  if (extra) extra.open = Boolean(booking.address || booking.notes);
  editor.open = true;
  editor.scrollIntoView();
  form.elements.namedItem('name').focus();
}

function resetEditor() {
  form.reset();
  const extra = form.querySelector('details');
  if (extra) extra.open = false;
  void populate();
  editing = null;
  requestId = crypto.randomUUID();
  document.querySelector('#booking-editor-title').textContent = 'Nieuwe reservatie';
}

async function showPanel() {
  setBookingView(location.hash === '#afhalen-gepland' ? 'pickup-scheduled' : 'planned');
  await loadBookings();
  login.hidden = true;
  panel.hidden = false;
  logout.hidden = false;
  showView(Boolean(location.hash));
  document.dispatchEvent(new Event('workshop:signed-in'));
  report();
}

login.addEventListener('submit', async event => {
  event.preventDefault();
  const button = login.querySelector('button');
  button.disabled = true;
  try {
    await request(api, { ...Object.fromEntries(new FormData(login)), action: 'login' });
    login.reset();
    await showPanel();
  } catch (error) {
    handleError(error);
  } finally {
    button.disabled = false;
  }
});

logout.addEventListener('click', async () => {
  try {
    await request(api, { action: 'logout' });
  } catch (error) {
    handleError(error);
  } finally {
    results.replaceChildren();
    resetEditor();
    editor.open = false;
    panel.hidden = true;
    logout.hidden = true;
    login.hidden = false;
    document.dispatchEvent(new Event('workshop:signed-out'));
  }
});

form.addEventListener('input', () => { requestId = crypto.randomUUID(); });
form.addEventListener('submit', async event => {
  event.preventDefault();
  const button = form.querySelector('button');
  if (button.disabled) return;
  button.disabled = true;
  try {
    await request(api, { ...reservationInput(form, requestId), action: editing ? 'update' : 'create', id: editing });
    resetEditor();
    editor.open = false;
    await loadBookings();
    report('Reservatie opgeslagen.');
  } catch (error) {
    handleError(error);
  } finally {
    button.disabled = false;
  }
});

document.querySelector('#booking-new').addEventListener('click', () => {
  resetEditor();
  editor.open = true;
  form.elements.namedItem('name').focus();
});
document.querySelector('#admin-booking-reset').addEventListener('click', () => {
  resetEditor();
  editor.open = false;
  document.querySelector('#booking-new').focus();
});
search.elements.status.addEventListener('change', () => {
  setBookingView(search.elements.status.value);
  search.requestSubmit();
});
search.addEventListener('submit', event => {
  event.preventDefault();
  page = 1;
  loadBookings().catch(handleError);
});
prev.addEventListener('click', () => { page--; loadBookings().catch(handleError); });
next.addEventListener('click', () => { page++; loadBookings().catch(handleError); });
document.addEventListener('workshop:view', event => {
  if (event.detail === 'reservaties') void loadBookings().catch(handleError);
});
function refreshAppointments() {
  if (panel.hidden || document.hidden) return;
  if (!document.querySelector('#reservaties').hidden && !editor.open && !results.contains(document.activeElement) &&
      !results.querySelector('.workshop-internal-note[open], .workshop-pickup-editor[open]')) {
    void loadBookings().catch(handleError);
  }
  document.dispatchEvent(new Event('workshop:refresh-appointments'));
}
document.addEventListener('visibilitychange', refreshAppointments);
window.addEventListener('focus', refreshAppointments);
window.setInterval(refreshAppointments, 30000);

showPanel().catch(error => {
  handleError(error);
  if (error.status === 401) report();
});

const outbox = document.querySelector('#outbox-results');
const outboxFeedback = document.querySelector('#outbox-message');
const notificationLabels = { booked: 'Reservatiebevestiging', admin_booked: 'Nieuwe webreservatie · beheerder', ready: 'Materiaal klaar', pickup: 'Afhaalbevestiging', admin_pickup: 'Afhaalmoment gekozen · beheerder' };
const deliveryLabels = { pending: 'In wachtrij', sent: 'Verzonden', failed: 'Mislukt' };

async function loadOutbox() {
  outboxFeedback.textContent = '';
  try {
    const events = await request(api + '?notifications=1');
    const cards = events.map(event => {
      const card = document.createElement('article');
      card.className = 'workshop-card';
      const text = document.createElement('p');
      text.textContent = 'SM-' + event.reference_number + ' · ' + notificationLabels[event.kind] + ' · ' +
        (event.last_error === 'superseded' ? 'Vervallen' : deliveryLabels[event.status]) + ' · ' + event.attempts + ' poging(en) · ' +
        displayDateTime.format(new Date(event.sent_at || event.created_at));
      card.append(text);
      if (event.status === 'failed' && event.last_error === 'invalid') {
        card.append(action('Opnieuw proberen', async () => {
          await request(api, { area: 'communications', action: 'retry', id: event.id });
          await loadOutbox();
        }));
      } else if (event.last_error === 'review') {
        const review = document.createElement('p');
        review.textContent = 'Controleer de afleverstatus in Resend.';
        card.append(review);
      }
      return card;
    });
    if (!cards.length) outboxFeedback.textContent = 'Er zijn nog geen verzendingen.';
    outbox.replaceChildren(...cards);
  } catch (error) {
    outboxFeedback.textContent = error.message;
  }
}
document.querySelector('#outbox-refresh').addEventListener('click', loadOutbox);
document.querySelector('#verzendingen').addEventListener('toggle', event => {
  if (event.currentTarget.open && !panel.hidden) void loadOutbox();
});
document.addEventListener('workshop:signed-out', () => { outbox.replaceChildren(); outboxFeedback.textContent = ''; });


// Read the daily snapshot independently of the operational dashboard refresh.
const totalsMessage = document.querySelector('#workshop-totals-message');
const totalSkis = document.querySelector('#workshop-total-skis');
const totalSnowboards = document.querySelector('#workshop-total-snowboards');
const totalsFormatter = new Intl.NumberFormat('nl-BE');
let lastTotalsAttempt = 0;
let lastTotalsDay = '';
const totalsDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Brussels', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function totalsSyncWindow() {
  const p = Object.fromEntries(totalsDay.formatToParts(new Date()).map(({ type, value }) => [type, value]));
  const date = Date.UTC(+p.year, +p.month - 1, +p.day);
  return new Date(date - (+p.hour * 60 + +p.minute < 365 ? 86400000 : 0)).toISOString().slice(0, 10);
}
let totalsRequest;
function clearTotals(message) {
  totalSkis.textContent = '–';
  totalSnowboards.textContent = '–';
  totalsMessage.textContent = message;
}
async function loadExcelTotals() {
  if (panel.hidden || document.hidden || document.querySelector('#overzicht').hidden || totalsRequest) return;
  const day = totalsSyncWindow();
  if (lastTotalsDay === day || Date.now() - lastTotalsAttempt < 300000) return;
  lastTotalsAttempt = Date.now();
  const controller = new AbortController();
  totalsRequest = controller;
  try {
    const data = await request(api + '?excel-totals', undefined, controller.signal);
    if (controller.signal.aborted || panel.hidden) return;
    if (!data.available) {
      clearTotals(data.reason === 'not-configured' ? 'Excel-totalen nog niet gekoppeld.' : 'Excel-totalen tijdelijk niet beschikbaar.');
      return;
    }
    totalSkis.textContent = totalsFormatter.format(data.skis);
    totalSnowboards.textContent = totalsFormatter.format(data.snowboards);
    totalsMessage.textContent = (data.stale ? 'Excel · laatste synchronisatie (verouderd) ' : 'Excel · bijgewerkt ') + displayDateTime.format(new Date(data.checkedAt));
    lastTotalsDay = day;
  } catch (error) {
    if (!controller.signal.aborted) {
      clearTotals('Excel-totalen tijdelijk niet beschikbaar.');
      if (error.status === 401) handleError(error);
    }
  } finally {
    if (totalsRequest === controller) {
      totalsRequest = undefined;
    }
  }
}
document.addEventListener('workshop:signed-in', () => { void loadExcelTotals(); });
document.addEventListener('workshop:refresh-appointments', () => { void loadExcelTotals(); });
document.addEventListener('workshop:view', event => { if (event.detail === 'overzicht') void loadExcelTotals(); });
document.addEventListener('workshop:signed-out', () => {
  totalsRequest?.abort();
  totalsRequest = undefined;
  lastTotalsAttempt = 0;
  lastTotalsDay = '';
  clearTotals('Excel-totalen laden…');
});
