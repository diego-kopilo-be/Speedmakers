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
  return { ...values, skis: Number(values.skis), snowboards: Number(values.snowboards), requestId };
}

export function bindDropSlots(form, { publicForm = false, onError = () => {} } = {}) {
  const drop = form.elements.namedItem('dropDate');
  const due = form.elements.namedItem('dueDate');
  const select = form.elements.namedItem('dropSlot');
  let active;
  if (publicForm) drop.min = dateFormatter.format(new Date());

  async function populate(selected = '') {
    active?.abort();
    const date = drop.value;
    select.replaceChildren(new Option(date ? 'Kies een tijdslot' : 'Kies eerst een datum', ''));
    due.min = date;
    if (!date) return;
    if (selected) select.append(new Option(selected + ' (huidig)', selected, true, true));
    const controller = new AbortController();
    active = controller;
    try {
      const result = await request('/api/workshop-booking?date=' + encodeURIComponent(date), undefined, controller.signal);
      if (controller.signal.aborted) return;
      if (!result.slots.length && !selected) throw new Error('Geen beschikbare aflevertijdsloten. Kies een andere datum.');
      select.replaceChildren(new Option('Kies een tijdslot', ''), ...result.slots.map(slot => new Option(slot.start + ' – ' + slot.end, slot.start)));
      if (selected && !result.slots.some(slot => slot.start === selected)) select.append(new Option(selected + ' (huidig)', selected));
      select.value = selected;
    } catch (error) {
      if (!controller.signal.aborted) onError(error.message);
    }
  }
  drop.addEventListener('change', () => { onError(''); void populate(); });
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
