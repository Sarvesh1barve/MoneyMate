import { Body, Entry } from './models';
import { settlements } from './finance';

export interface Family {
  name: string;
  coordinatorId: string;
  members: string[];
}
export interface Balance {
  id: string;
  net: number;
}

export function familyError(families: Family[], participants: Entry[]) {
  const active = new Set(participants.filter((p) => p.body['active'] !== false).map((p) => p.id));
  const seen = new Set<string>(),
    names = new Set<string>();
  for (const group of families) {
    const name = group.name.trim().toLowerCase();
    if (!name || name.length > 60) return 'Enter a family name of up to 60 characters.';
    if (names.has(name)) return 'Use a different name for each family.';
    names.add(name);
    if (group.members.length < 2) return 'Choose at least two participants in each family.';
    if (!group.members.includes(group.coordinatorId))
      return 'Choose a coordinator from this family.';
    for (const id of group.members) {
      if (!active.has(id)) return 'Choose active participants from this trip.';
      if (seen.has(id)) return 'Each person can belong to only one family.';
      seen.add(id);
    }
  }
  return '';
}

// Keep contributions, purchases and confirmed payments on the original people.
// Only the suggested routes use these combined totals.
export function familyPlan(rows: Balance[], families: Family[]) {
  const byMember = new Map<string, Family>();
  const signature = new Map<string, string>();
  for (const f of families) {
    for (const id of f.members) byMember.set(id, f);
    signature.set(f.coordinatorId, [...f.members].sort().join(','));
  }
  const grouped = new Map<string, number>();
  const coordinator = (id: string) => byMember.get(id)?.coordinatorId || id;
  for (const row of rows) {
    const id = coordinator(row.id);
    grouped.set(id, (grouped.get(id) || 0) + row.net);
  }
  const totals = Array.from(grouped, ([id, net]) => ({ id, net }));
  function route(from: string, to: string) {
    const a = signature.get(from) || '',
      b = signature.get(to) || '';
    return a || b ? a + '/' + b : '';
  }
  function valid(b: Body) {
    return (
      b['from'] !== b['to'] &&
      coordinator(b['from']) === b['from'] &&
      coordinator(b['to']) === b['to'] &&
      (grouped.get(b['from']) || 0) <= -b['amount'] &&
      (grouped.get(b['to']) || 0) >= b['amount']
    );
  }
  function review(b: Body) {
    return (
      ['Pending', 'Paid'].includes(b['status']) &&
      (route(b['from'], b['to']) !== (b['familyRoute'] || '') || !valid(b))
    );
  }
  return { byMember, grouped, totals, route, valid, review, transfers: settlements(totals) };
}
