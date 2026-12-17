import { workshop } from '../content/business.js';

const dateTime = new Intl.DateTimeFormat('nl-BE', {
  dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Brussels',
});
const location = workshop.street + ', ' + workshop.city;
const calendarDate = date => date.split('-').reverse().join('/');
const lines = (...items) => items.join('\n');

export function notification(kind, booking, statusUrl) {
  if (kind === 'admin_booked') return {
    subject: 'Nieuwe webreservatie SM-' + booking.reference + ' bij Speedmakers',
    text: lines('Er is een nieuwe reservatie via de Speedmakers-website.', '',
      'Reservatie SM-' + booking.reference,
      'Afleveren: ' + dateTime.format(new Date(booking.drop)),
      'Materiaal: ' + booking.skis + ' paar ski’s en ' + booking.snowboards + ' snowboard(s)',
      'Gewenste afhaaldatum: ' + calendarDate(booking.due), '',
      'Open de werkplaats voor de reservatiegegevens.', statusUrl),
  };
  if (kind === 'admin_pickup') return {
    subject: 'Afhaalmoment gekozen voor SM-' + booking.reference + ' bij Speedmakers',
    text: lines('De klant heeft een afhaalmoment gekozen.', '',
      'Reservatie SM-' + booking.reference,
      'Afhalen: ' + dateTime.format(new Date(booking.pickup)), '',
      'Bekijk het afhaalmoment in de werkplaats.', statusUrl),
  };
  const opening = lines('Dag ' + booking.name + ',', '', 'Reservatie SM-' + booking.reference);
  const footer = lines('', statusUrl, '', 'Tot binnenkort!', 'Speedmakers');
  if (kind === 'booked') return {
    subject: 'Je onderhoudsreservatie bij Speedmakers',
    text: lines(opening, '', 'Afleveren: ' + dateTime.format(new Date(booking.drop)), location,
      'Materiaal: ' + booking.skis + ' paar ski’s en ' + booking.snowboards + ' snowboard(s)',
      'Gewenste afhaaldatum: ' + calendarDate(booking.due), footer),
  };
  if (kind === 'ready') return {
    subject: 'Je materiaal is klaar bij Speedmakers',
    text: lines(opening, '', 'Je materiaal is klaar. Kies je afhaalmoment via deze link.', footer),
  };
  if (kind === 'pickup') return {
    subject: 'Je afhaalmoment bij Speedmakers is bevestigd',
    text: lines(opening, '', 'Afhalen: ' + dateTime.format(new Date(booking.pickup)), location, footer),
  };
  throw new Error('Onbekend notificatietype.');
}
