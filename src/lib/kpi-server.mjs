import { rpc, WorkshopError } from './workshop-server.mjs';
import { uuidPattern } from './booking-server.mjs';

function integer(value, maximum, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new WorkshopError(422, 'Controleer de aantallen en bedragen.');
  }
  return value;
}

function extraId(value) {
  if (typeof value !== 'string' || !uuidPattern.test(value)) throw new WorkshopError(422, 'Ongeldige registratie.');
  return value;
}

export function readKpi(config) {
  return rpc('workshop_kpi_get', {}, config);
}

export function changeKpi(input, config) {
  if (input.action === 'save-settings') {
    return rpc('workshop_kpi_save', {
      p_revision: integer(input.revision, 2147483646),
      p_skis: integer(input.skis, 1000000),
      p_snowboards: integer(input.snowboards, 1000000),
      p_ski_cents: integer(input.skiCents, 1000000),
      p_snowboard_cents: integer(input.snowboardCents, 1000000),
      p_extra_cents: integer(input.extraCents, 1000000000),
    }, config);
  }
  if (input.action === 'add-extra') {
    const description = typeof input.description === 'string' ? input.description.trim() : '';
    if (!description || description.length > 120) throw new WorkshopError(422, 'Geef een korte omschrijving.');
    return rpc('workshop_kpi_add_extra', {
      p_id: extraId(input.id), p_description: description, p_amount_cents: integer(input.amountCents, 1000000, 1),
    }, config);
  }
  if (input.action === 'void-extra') return rpc('workshop_kpi_void_extra', { p_id: extraId(input.id) }, config);
  throw new WorkshopError(422, 'Ongeldige KPI-actie.');
}
