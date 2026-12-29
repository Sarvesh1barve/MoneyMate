import { Body, Entry } from './models';

export const planTypes = [
  { value: 'ACTIVITY', label: 'Activity' },
  { value: 'TRAVEL', label: 'Travel / tickets' },
  { value: 'STAY', label: 'Hotel / stay' },
  { value: 'CONTACT', label: 'Important contact' },
  { value: 'NOTE', label: 'Note' },
];

export function mapsUrl(location: string, directions = false, origin = ''): string {
  const url = new URL(`https://www.google.com/maps/${directions ? 'dir' : 'search'}/`);
  url.searchParams.set('api', '1');
  url.searchParams.set(directions ? 'destination' : 'query', location);
  if (directions && origin) url.searchParams.set('origin', origin);
  return url.href;
}

export function planningRows(entries: Entry[], trip: string, type = '', search = ''): Entry[] {
  const query = search.trim().toLocaleLowerCase();
  return entries
    .filter((e) => e.kind === 'plan' && e.tripId === trip && !e.deleted)
    .filter((e) => !type || e.body['planType'] === type)
    .filter((e) =>
      Object.values(e.body).some((value) => String(value).toLocaleLowerCase().includes(query)),
    )
    .sort(
      (a, b) =>
        (a.body['date'] || '9999').localeCompare(b.body['date'] || '9999') ||
        (a.body['time'] || '00:00').localeCompare(b.body['time'] || '00:00') ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.id.localeCompare(b.id),
    );
}

export function validatePlan(b: Body, validDate: (date: string) => boolean) {
  const fields: Record<string, number> = {
    title: 160,
    notes: 2000,
    location: 300,
    destination: 300,
    service: 160,
    bookingReference: 80,
    seat: 80,
    contactName: 100,
    phone: 30,
    bookingUrl: 2000,
    date: 10,
    endDate: 10,
    time: 5,
    endTime: 5,
  };
  for (const [key, max] of Object.entries(fields)) {
    if (b[key] === undefined || b[key] === null) b[key] = '';
    if (typeof b[key] !== 'string' || b[key].length > max)
      throw Error(`Check ${key} (up to ${max} characters).`);
    b[key] = b[key].trim();
  }
  if (!b['title']) throw Error('Give this plan a title.');
  if (!planTypes.some((t) => t.value === b['planType'])) throw Error('Choose a plan type.');
  if (!['Planned', 'Booked', 'Done', 'Cancelled'].includes(b['status']))
    throw Error('Choose a plan status.');
  for (const key of ['date', 'endDate'])
    if (b[key] && !validDate(b[key])) throw Error('Enter a valid calendar date.');
  for (const key of ['time', 'endTime'])
    if (b[key] && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(b[key]))
      throw Error('Enter a valid local time.');
  if (
    !b['date'] &&
    (b['time'] || b['endDate'] || ['ACTIVITY', 'TRAVEL', 'STAY'].includes(b['planType']))
  )
    throw Error('Choose a starting date.');
  if (!b['endDate'] && b['endTime']) throw Error('Choose an ending date.');
  if (
    b['endDate'] &&
    (b['endDate'] < b['date'] ||
      (b['date'] === b['endDate'] && b['time'] && b['endTime'] && b['endTime'] < b['time']))
  )
    throw Error('The end must follow the start.');
  if (b['phone'] && !/^[+0-9() .-]{3,30}$/.test(b['phone']))
    throw Error('Enter a valid contact number.');
  if (b['bookingUrl']) {
    let url: URL;
    try {
      url = new URL(b['bookingUrl']);
    } catch {
      throw Error('Enter a full HTTPS booking link.');
    }
    if (url.protocol !== 'https:' || url.username || url.password)
      throw Error('Booking links must use HTTPS without credentials.');
  }
}
