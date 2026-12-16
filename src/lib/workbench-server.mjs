import { attachPickupUrls } from './status-server.mjs';
import { uuidPattern } from './booking-server.mjs';
import { receive } from './workbench.mjs';
import { rpc, WorkshopError } from './workshop-server.mjs';

export function readOverview(config) {
  return rpc('workshop_overview', {}, config);
}

export async function readQueue(query, config, stage = 'all') {
  if (typeof query !== 'string' || query.length > 254) throw new WorkshopError(422, 'Zoek op naam, reservatienummer of materiaallabel.');
  if (!['all', 'received', 'working', 'ready'].includes(stage)) throw new WorkshopError(422, 'Kies een geldige werkplaatsstatus.');
  const result = await rpc('workshop_queue', { p_query: query.trim(), p_stage: stage }, config);
  return { ...result, bookings: await attachPickupUrls(result.bookings, config) };
}

function optionalText(value, length) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.length > length) throw new WorkshopError(422, 'Controleer merk, kleur en opmerkingen.');
  return value.trim() || null;
}

export async function changeWorkbench(input, config) {
  if (input.action === 'save-note') {
    if (!uuidPattern.test(input.id) || typeof input.previous !== 'string' || typeof input.notes !== 'string' ||
        input.previous.length > 2000 || input.notes.length > 1000) {
      throw new WorkshopError(422, 'Controleer de interne notitie. Gebruik maximaal 1000 tekens.');
    }
    return rpc('workshop_set_internal_notes', { p_id: input.id, p_previous: input.previous, p_notes: input.notes.trim() }, config);
  }
  if (input.action === 'receive' && uuidPattern.test(input.id) && Array.isArray(input.items) && input.items.length <= 200) {
    let details;
    try {
      details = receive(input.id, input.skis, input.snowboards, input.items.map(item => item.label));
    } catch (error) {
      throw new WorkshopError(422, error.message);
    }
    const items = details.map(({ label, type }, index) => ({
      label, type, brand: optionalText(input.items[index].brand, 120),
      color: optionalText(input.items[index].color, 80), notes: optionalText(input.items[index].notes, 1000),
    }));
    await rpc('workshop_receive', { p_booking: input.id, p_items: items }, config);
    return { saved: true };
  }
  if (input.action === 'item-status' && uuidPattern.test(input.id) &&
      ['received', 'working', 'ready', 'collected'].includes(input.status)) {
    const status = await rpc('workshop_item_status', { p_item: input.id, p_next: input.status }, config);
    return { status };
  }
  throw new WorkshopError(422, 'Ongeldige werkplaatsactie.');
}
