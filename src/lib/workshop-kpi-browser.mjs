import { request, displayDateTime } from './workshop-browser.mjs';

const euro = new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR' });
const number = new Intl.NumberFormat('nl-BE');
const currency = cents => euro.format(cents / 100);
const cents = input => Math.round(input.valueAsNumber * 100);

export function bindKpi(onSessionError) {
  const view = document.querySelector('#kpi');
  const feedback = view.querySelector('#kpi-feedback');
  const dashboard = view.querySelector('#kpi-dashboard');
  const details = view.querySelector('#kpi-settings');
  const form = view.querySelector('#kpi-settings-form');
  const extras = view.querySelector('#kpi-extras');
  const extraForm = view.querySelector('#kpi-extra-form');
  const list = view.querySelector('#kpi-extra-list');
  const refresh = view.querySelector('#kpi-refresh');
  const save = view.querySelector('#kpi-save');
  const api = '/api/workshop-admin';
  let settings = null;
  let extraId = crypto.randomUUID();
  let active = false;
  let generation = 0;
  let busy = false;

  function setText(id, value) { view.querySelector('#' + id).textContent = value; }
  function controls(disabled) {
    for (const control of view.querySelectorAll('button, input')) control.disabled = disabled;
  }

  function render(data) {
    settings = data.settings;
    details.hidden = false;
    dashboard.hidden = !settings;
    extras.hidden = !settings;
    if (!settings) {
      details.open = true;
      save.textContent = 'Beginsituatie activeren';
      setText('kpi-setup-note', 'Vul alle materiaal in dat al afgehaald is op het moment van activeren, ook gedeeltelijke afhalingen. Daarna wordt elke nieuwe afhaling automatisch geteld.');
      return;
    }
    const fields = form.elements;
    fields.skis.value = settings.baseline_skis;
    fields.snowboards.value = settings.baseline_snowboards;
    fields.skiPrice.value = (settings.ski_cents / 100).toFixed(2);
    fields.boardPrice.value = (settings.snowboard_cents / 100).toFixed(2);
    fields.extra.value = (settings.baseline_extra_cents / 100).toFixed(2);
    save.textContent = 'Instellingen opslaan';
    setText('kpi-setup-note', 'Corrigeer indien nodig de beginsituatie op ' + displayDateTime.format(new Date(settings.cutover_at)) + '. De automatische telling blijft behouden.');
    setText('kpi-skis', number.format(data.total_skis));
    setText('kpi-snowboards', number.format(data.total_snowboards));
    setText('kpi-ski-amount', currency(data.ski_total_cents));
    setText('kpi-board-amount', currency(data.snowboard_total_cents));
    setText('kpi-ski-new', '+' + number.format(data.new_skis) + ' sinds activering');
    setText('kpi-board-new', '+' + number.format(data.new_snowboards) + ' sinds activering');
    setText('kpi-extra-total', currency(data.extra_total_cents));
    setText('kpi-total', currency(data.total_cents));
    setText('kpi-period', 'Automatische telling actief sinds ' + displayDateTime.format(new Date(settings.cutover_at)) + '.');
    list.replaceChildren();
    for (const entry of data.extras) {
      const row = document.createElement('article');
      row.className = 'workshop-kpi-entry';
      const title = document.createElement('strong');
      title.textContent = entry.description;
      const meta = document.createElement('small');
      meta.textContent = displayDateTime.format(new Date(entry.created_at));
      const amount = document.createElement('b');
      amount.textContent = currency(entry.amount_cents);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'secondary';
      remove.textContent = 'Corrigeren';
      remove.setAttribute('aria-label', 'Corrigeer registratie: ' + entry.description);
      remove.addEventListener('click', () => {
        if (confirm('Dit extra bedrag intrekken? Voeg zo nodig een gecorrigeerd bedrag toe.')) {
          void run(() => request(api, { area: 'kpi', action: 'void-extra', id: entry.id }), 'Extra bedrag ingetrokken.');
        }
      });
      row.append(title, amount, meta, remove);
      list.append(row);
    }
    if (!data.extras.length) {
      const empty = document.createElement('p');
      empty.textContent = 'Nog geen extra bedragen sinds de activering.';
      list.append(empty);
    }
  }

  async function run(operation, success = '', after = () => {}) {
    if (!active || busy) return;
    const token = generation;
    busy = true;
    controls(true);
    feedback.textContent = 'Bezig met laden…';
    try {
      const data = await operation();
      if (!active || generation !== token) return;
      render(data);
      after();
      feedback.textContent = success;
    } catch (error) {
      if (!active || generation !== token) return;
      if (error.status === 401) onSessionError(error);
      else feedback.textContent = error.message || 'Probeer het later opnieuw.';
    } finally {
      if (generation === token) {
        busy = false;
        controls(false);
      }
    }
  }

  function load() { return run(() => request(api + '?kpi=1')); }
  refresh.addEventListener('click', load);
  document.addEventListener('workshop:signed-in', () => {
    active = true;
    if (!view.hidden) void load();
  });
  document.addEventListener('workshop:view', event => { if (event.detail === 'kpi') void load(); });
  document.addEventListener('workshop:signed-out', () => {
    active = false;
    generation++;
    busy = false;
    settings = null;
    form.reset();
    extraForm.reset();
    controls(false);
    details.hidden = dashboard.hidden = extras.hidden = true;
    details.open = false;
    list.replaceChildren();
    for (const id of ['kpi-skis','kpi-snowboards','kpi-ski-amount','kpi-board-amount','kpi-ski-new','kpi-board-new','kpi-extra-total','kpi-total','kpi-period']) setText(id, '');
    feedback.textContent = '';
    extraId = crypto.randomUUID();
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!settings && !confirm('Beginsituatie nu activeren? Controleer dat ook gedeeltelijke afhalingen in de beginaantallen zijn opgenomen.')) return;
    const fields = form.elements;
    const body = {
      area: 'kpi', action: 'save-settings', revision: settings?.revision ?? 0,
      skis: fields.skis.valueAsNumber, snowboards: fields.snowboards.valueAsNumber,
      skiCents: cents(fields.skiPrice), snowboardCents: cents(fields.boardPrice), extraCents: cents(fields.extra),
    };
    void run(() => request(api, body), 'Beginsituatie en tarieven opgeslagen.', () => { details.open = false; });
  });
  extraForm.addEventListener('input', () => { extraId = crypto.randomUUID(); });
  extraForm.addEventListener('submit', event => {
    event.preventDefault();
    const body = { area: 'kpi', action: 'add-extra', id: extraId,
      description: extraForm.elements.description.value.trim(), amountCents: cents(extraForm.elements.amount) };
    void run(() => request(api, body), 'Extra bedrag toegevoegd.', () => {
      extraForm.reset();
      extraId = crypto.randomUUID();
    });
  });
}
