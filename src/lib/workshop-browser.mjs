export const bookingStatusLabels = {
  planned: 'Gepland', received: 'Ontvangen', working: 'In onderhoud',
  ready: 'Klaar', collected: 'Afgehaald', cancelled: 'Geannuleerd',
};

export const dateFormatter = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Brussels' });
export const timeFormatter = new Intl.DateTimeFormat('nl-BE', {
  timeZone: 'Europe/Brussels', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
export const displayDateTime = new Intl.DateTimeFormat('nl-BE', {
  timeZone: 'Europe/Brussels', dateStyle: 'medium', timeStyle: 'short',
});

export async function request(url, body, signal) {
  const response = await fetch(url, body === undefined ? { signal } : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
  });
  const result = response.headers.get('Content-Type')?.includes('application/json') ? await response.json() : null;
  if (!response.ok || !result) {
    throw Object.assign(new Error(result?.error || 'De werkplaats is tijdelijk niet beschikbaar.'), { status: response.status });
  }
  return result;
}

export function reservationInput(form, requestId) {
  const values = Object.fromEntries(new FormData(form));
  if (!values.email.trim() && !values.phone.trim()) {
    throw new Error('Vul je e-mailadres of gsm-nummer in.');
  }
  return { ...values, skis: Number(values.skis), snowboards: Number(values.snowboards), requestId };
}

export function bindDropSlots(form, { publicForm = false, pickup = false, onError = () => {} } = {}) {
  const dateField = form.elements.namedItem(pickup ? 'pickupDate' : 'dropDate');
  const due = form.elements.namedItem('dueDate');
  const select = form.elements.namedItem(pickup ? 'pickupSlot' : 'dropSlot');
  let active;
  if (publicForm || pickup) dateField.min = dateFormatter.format(new Date());

  async function populate(selected = '') {
    active?.abort();
    const date = dateField.value;
    select.replaceChildren(new Option(date ? 'Kies een tijdslot' : 'Kies eerst een datum', ''));
    if (due) due.min = date;
    if (!date) return;
    if (selected) select.append(new Option(selected + ' (huidig)', selected, true, true));
    const controller = new AbortController();
    active = controller;
    try {
      const result = await request('/api/workshop-booking?date=' + encodeURIComponent(date), undefined, controller.signal);
      if (controller.signal.aborted) return;
      if (!result.slots.length && !selected) throw new Error('Geen beschikbare tijdsloten. Kies een andere datum.');
      select.replaceChildren(new Option('Kies een tijdslot', ''), ...result.slots.map(slot => new Option(slot.start + ' – ' + slot.end, slot.start)));
      if (selected && !result.slots.some(slot => slot.start === selected)) select.append(new Option(selected + ' (huidig)', selected));
      select.value = selected;
    } catch (error) {
      if (!controller.signal.aborted) onError(error.message);
    }
  }
  dateField.addEventListener('change', () => { onError(''); void populate(); });
  return populate;
}

export function whatsAppUrl(phone, message) {
  const number = typeof phone === 'string' ? phone.trim() : '';
  const digits = number.replace(/\D/g, '');
  const international = digits.startsWith('00') ? digits.slice(2) :
    number.startsWith('+') ? digits : digits.startsWith('0') ? '32' + digits.slice(1) : '';
  return /^[1-9]\d{7,14}$/.test(international)
    ? 'https://wa.me/' + international + '?text=' + encodeURIComponent(message) : null;
}

export function pickupEditor(booking, onSaved) {
  const editor = document.createElement('details');
  editor.className = 'workshop-pickup-editor';
  const heading = document.createElement('summary');
  heading.textContent = booking.pickup_at ? 'Afhaling wijzigen' : 'Afhaling inplannen';
  const form = document.createElement('form');
  form.innerHTML = `
    <label>Afhaaldatum<input type="date" name="pickupDate" required></label>
    <label>Afhaaltijdslot<select name="pickupSlot" required><option value="">Kies eerst een datum</option></select></label>
    <div class="workshop-actions"><button type="submit">Afhaling opslaan</button></div>
    <p role="status" hidden></p>`;
  editor.append(heading, form);

  const date = form.elements.namedItem('pickupDate');
  const slot = form.elements.namedItem('pickupSlot');
  const button = form.querySelector('button');
  const feedback = form.querySelector('[role="status"]');
  function report(message = '') {
    feedback.textContent = message;
    feedback.hidden = !message;
  }
  const populate = bindDropSlots(form, { pickup: true, onError: report });
  editor.addEventListener('toggle', () => {
    if (!editor.open || !booking.pickup_at || date.value) return;
    const planned = new Date(booking.pickup_at);
    const plannedDate = dateFormatter.format(planned);
    if (plannedDate < date.min) return;
    date.value = plannedDate;
    void populate(timeFormatter.format(planned));
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    report();
    try {
      await request('/api/workshop-admin', {
        action: 'schedule-pickup', id: booking.id, date: date.value, time: slot.value,
        previous: booking.pickup_at ?? null,
      });
      editor.open = false;
      await onSaved();
    } catch (error) {
      editor.open = true;
      report(error.message);
    } finally {
      button.disabled = false;
    }
  });
  return editor;
}

export function pickupContactActions(booking, report) {
  const opening = 'Dag ' + booking.name + ', je materiaal bij Speedmakers is klaar om af te halen (SM-' +
    booking.reference_number + ').';
  const actions = [];
  const whatsapp = whatsAppUrl(booking.phone, booking.pickup_url ?
    opening + '\n\nKies je datum en tijdslot: ' + booking.pickup_url :
    opening + ' Laat gerust weten wanneer je langskomt.');
  if (whatsapp) {
    const link = document.createElement('a');
    link.className = 'workshop-contact-action';
    link.href = whatsapp;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'Stuur WhatsApp';
    actions.push(link);
  }
  if (booking.pickup_url) {
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'secondary';
    copy.textContent = 'Kopieer afhaallink';
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(booking.pickup_url);
        report('Afhaallink gekopieerd.');
      } catch {
        report('De afhaallink kon niet worden gekopieerd.');
      }
    };
    actions.push(copy);
  }
  return actions;
}

export function bookingContactDetails(booking) {
  const section = document.createElement('section');
  const heading = document.createElement('strong');
  heading.textContent = 'Contactgegevens';
  section.append(heading);
  const links = document.createElement('div');
  links.className = 'workshop-actions';
  const phone = booking.phone?.replace(/[^+0-9]/g, '');
  for (const [label, href] of [[booking.phone, phone && 'tel:' + phone],
    [booking.email, booking.email && 'mailto:' + booking.email]]) {
    if (!href) continue;
    const link = document.createElement('a');
    link.textContent = label;
    link.href = href;
    links.append(link);
  }
  if (links.childElementCount) section.append(links);
  if (booking.address) {
    const address = document.createElement('p');
    address.textContent = booking.address;
    section.append(address);
  }
  if (section.childElementCount === 1) {
    const empty = document.createElement('p');
    empty.textContent = 'Geen contactgegevens beschikbaar.';
    section.append(empty);
  }
  return section;
}

export function bookingInternalNote(booking) {
  const section = document.createElement('details');
  section.className = 'workshop-internal-note';
  const summary = document.createElement('summary');
  section.append(summary);

  let previous = booking.internal_notes ?? '';
  summary.textContent = previous ? 'Interne notitie bekijken' : 'Interne notitie toevoegen';
  if (['collected', 'cancelled'].includes(booking.status)) {
    if (!previous) return document.createDocumentFragment();
    const text = document.createElement('p');
    text.textContent = previous;
    section.append(text);
    return section;
  }

  const form = document.createElement('form');
  const label = document.createElement('label');
  label.textContent = 'Interne notitie';
  const input = document.createElement('textarea');
  input.rows = 3;
  input.maxLength = 1000;
  input.value = previous;
  label.append(input);
  const save = document.createElement('button');
  save.textContent = 'Notitie opslaan';
  const feedback = document.createElement('p');
  feedback.setAttribute('role', 'status');
  form.append(label, save, feedback);
  section.append(form);

  form.onsubmit = async event => {
    event.preventDefault();
    const notes = input.value.trim();
    save.disabled = true;
    input.readOnly = true;
    feedback.textContent = '';
    try {
      await request('/api/workshop-admin', { area: 'workbench', action: 'save-note', id: booking.id, previous, notes });
      previous = notes;
      input.value = notes;
      summary.textContent = notes ? 'Interne notitie bekijken' : 'Interne notitie toevoegen';
      feedback.textContent = 'Notitie opgeslagen.';
    } catch (error) {
      feedback.textContent = error.message || 'Notitie kon niet worden opgeslagen.';
    } finally {
      input.readOnly = false;
      save.disabled = false;
    }
  };
  return section;
}
