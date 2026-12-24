import { TIE_AT } from './character';
import type { CareerChar } from './skills';

/**
 * Grudges and friendships (13 §4.3): who someone on your staff gets on with,
 * and who they'd like a word with. The scores come from fights
 * (`relationshipDeltas`); a colleague is looked up on the payroll, an opponent
 * from the note made when they earned a grudge.
 */
export interface Nemesis {
  id: string;
  name: string;
  career: string;
  company: string;
}

/** `friend` and `grudge` are the scores a fight takes notice of; `warm` and `cool` are on the way there. */
export type TieKind = 'friend' | 'warm' | 'cool' | 'grudge';

export interface WorkTie {
  id: string;
  name: string;
  career: string;
  score: number;
  kind: TieKind;
  /** The opponent's company; missing for a colleague. */
  company?: string;
}

/** How many opponents someone can hold a grudge against before the oldest is forgotten. */
const GRUDGES_KEPT = 6;

const kindOf = (score: number): TieKind => (score >= TIE_AT ? 'friend' : score > 0 ? 'warm' : score > -TIE_AT ? 'cool' : 'grudge');

/** After a fight: note down which of these opponents they now hold a grudge against, newest first. */
export function rememberNemeses(cc: CareerChar, opponents: readonly Nemesis[]): void {
  const now = opponents.filter((o) => (cc.c.relationships[o.id] ?? 0) <= -TIE_AT);
  if (!now.length) return;
  const ids = new Set(now.map((o) => o.id));
  cc.nemeses = [...now, ...(cc.nemeses ?? []).filter((o) => !ids.has(o.id))].slice(0, GRUDGES_KEPT);
}

/** Everyone they have feelings about that can still be named: colleagues, then opponents, strongest feelings first. */
export function workTies(cc: CareerChar, colleagues: readonly CareerChar[]): WorkTie[] {
  const score = (id: string): number => cc.c.relationships[id] ?? 0;
  const strongest = (a: WorkTie, b: WorkTie): number => Math.abs(b.score) - Math.abs(a.score);
  const staff: WorkTie[] = colleagues.filter((x) => x.c.id !== cc.c.id && score(x.c.id) !== 0).map((x) => ({ id: x.c.id, name: x.c.name, career: x.c.careers[x.c.careers.length - 1]!, score: score(x.c.id), kind: kindOf(score(x.c.id)) }));
  const others: WorkTie[] = (cc.nemeses ?? []).filter((o) => score(o.id) < 0).map((o) => ({ ...o, score: score(o.id), kind: kindOf(score(o.id)) }));
  return [...staff.sort(strongest), ...others.sort(strongest)];
}
