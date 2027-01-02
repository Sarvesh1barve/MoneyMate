import { Entry, Transfer, Body, Part } from './models';
import { minor, split } from './finance';

export function fundLedger(trip: Entry, payments: Entry[], expenses: Entry[]) {
  const received = new Map<string, number>();
  const held = new Map<string, number>();
  const add = (map: Map<string, number>, id: string, amount: number) =>
    map.set(id, (map.get(id) || 0) + amount);
  const owner = trip.body['ownerParticipantId'];
  for (const { body: b } of payments) {
    if (b['status'] !== 'Confirmed') continue;
    const holder = b['holderId'] || owner;
    if (b['to'] === trip.id) {
      add(received, b['from'], b['amount']);
      add(held, holder, b['amount']);
    }
    if (b['from'] === trip.id) {
      add(received, b['to'], -b['amount']);
      add(held, holder, -b['amount']);
    }
  }
  for (const { body: b } of expenses)
    if (b['payerId'] === trip.id) add(held, b['holderId'] || owner, -b['amount']);
  for (const move of (trip.body['moves'] || []) as Transfer[]) {
    add(held, move.from, -move.amount);
    add(held, move.to, move.amount);
  }
  return { received, held };
}

export function target(trip: Entry, person: Entry) {
  return (
    trip.body['targets']?.[person.id] ??
    (trip.body['fundRate'] || 0) * (1 + (person.body['guests'] || 0))
  );
}

// Copy the original parts so other groups keep their historical headcounts.
export function revisedSplit(
  original: Body,
  id: string,
  size: number,
  values: Record<string, string>,
) {
  const body = structuredClone(original);
  const equal = ['GROUP', 'EQUAL', 'SELECTED'].includes(body['method']);
  const parts: Part[] = body['parts'];
  if (equal) {
    if (body['method'] !== 'GROUP') for (const part of parts) part.value = 1;
    body['method'] = 'GROUP';
  }
  if (!parts.some((p) => p.participantId === id)) parts.push({ participantId: id, value: 0 });
  for (const part of parts) {
    if (part.participantId === id) part.headcount = size;
    if (equal) {
      if (part.participantId === id) part.value = size;
    } else {
      const input = values[part.participantId];
      if (!input?.trim()) throw Error('Enter each group’s allocation.');
      part.value =
        body['method'] === 'EXACT'
          ? minor(input, body['currency'])
          : body['method'] === 'PERCENT'
            ? minor(input, 'INR')
            : Number(input);
    }
  }
  body['allocations'] = split(body['amount'], body['method'], parts);
  return body;
}
