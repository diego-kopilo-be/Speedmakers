import {
  bindDropSlots, bookingStatusLabels, dateFormatter, displayDateTime, request, reservationInput, timeFormatter,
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

function showView(focus = false, notify = false) {
  const stage = [...panel.querySelectorAll('.workshop-stages a')].some(link => link.hash === location.hash);
  const view = views.find(section => '#' + section.id === location.hash) ||
    (stage ? document.querySelector('#werkvoorraad') :
      location.hash === '#verzendingen' ? document.querySelector('#instellingen') : views[0]);
  for (const section of views) section.hidden = section !== view;
  back.hidden = view.id === 'overzicht';
  if (location.hash === '#verzendingen') document.querySelector('#verzendingen').open = true;
  if (focus && !panel.hidden) {
    view.querySelector('h2').focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  if (notify && !panel.hidden) document.dispatchEvent(new CustomEvent('workshop:view', { detail: view.id }));
}

window.addEventListener('hashchange', () => showView(true, true));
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
  card.className = 'workshop-disclosure workshop-record';
  const summary = document.createElement('summary');
  const title = document.createElement('span');
  title.className = 'workshop-record-title';
  const name = document.createElement('strong');
  name.textContent = booking.name;
  const reference = document.createElement('small');
  reference.textContent = 'SM-' + booking.reference_number;
  title.append(name, reference);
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
  const contact = document.createElement('p');
  contact.textContent = [booking.email, booking.phone, booking.address].filter(Boolean).join(' · ');
  body.append(details, contact);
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
  if (booking.phone) {
    const dialing = booking.phone.replace(/\D/g, '');
    const international = dialing.startsWith('00') ? dialing.slice(2) :
      booking.phone.startsWith('+') ? dialing : dialing.startsWith('0') ? '32' + dialing.slice(1) : '';
    if (international) {
      const link = document.createElement('a');
      link.href = 'https://wa.me/' + international + '?text=' +
        encodeURIComponent('Dag ' + booking.name + ', even een bericht over je Speedmakers-reservatie SM-' + booking.reference_number + '.');
      link.rel = 'noopener noreferrer';
      link.target = '_blank';
      link.textContent = 'WhatsApp';
      actions.append(link);
    }
    actions.append(action('Statuslink intrekken', async () => {
      if (!confirm('De persoonlijke statuslink van SM-' + booking.reference_number + ' intrekken?')) return;
      await request(api, { area: 'communications', action: 'revoke', id: booking.id });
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

async function loadBookings() {
  const result = await request(api, { ...Object.fromEntries(new FormData(search)), action: 'search-bookings', page });
  const items = result.bookings.map(renderBooking);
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
  document.querySelector('#booking-filter-label').textContent = search.elements.status.selectedOptions[0].textContent;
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
showPanel().catch(error => {
  handleError(error);
  if (error.status === 401) report();
});

const outbox = document.querySelector('#outbox-results');
const outboxFeedback = document.querySelector('#outbox-message');
const notificationLabels = { booked: 'Reservatiebevestiging', ready: 'Materiaal klaar', pickup: 'Afhaalbevestiging' };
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
