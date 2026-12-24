import type { BattleEvent } from '@cc/sim';

/** The stretch of a fight worth showing to someone who missed it. */
export interface Moment {
  from: number;
  to: number;
  /** Who to point the camera at. */
  ids: number[];
  kos: number;
}

/** Knockouts this close together (ticks) are one moment. */
const TOGETHER = 50;
/** How much a cause adds to a knockout, which counts 10. */
const EXTRA: Partial<Record<BattleEvent['type'], number>> = { liquidated: 9, explosion: 6, landed: 4, revenge: 7, wallBroken: 5, refereeDown: 5 };

/**
 * The best moment of a fight: the pile-up with the most fighters going down
 * at once, and between equals the one with the better story. `isFighter`
 * leaves out animals and furniture.
 */
export function bestMoment(events: readonly BattleEvent[], isFighter: (id: number) => boolean): Moment | null {
  const kos = events.filter((e) => e.type === 'ko' && isFighter(e.b));
  const spice = events.filter((e) => EXTRA[e.type]);
  let best: Moment | null = null;
  let bestScore = 0;
  for (let i = 0; i < kos.length; i++) {
    const from = kos[i]!.t;
    const pile = kos.slice(i).filter((e) => e.t <= from + TOGETHER);
    const to = pile[pile.length - 1]!.t;
    let score = pile.length * 10;
    for (const e of spice) if (e.t >= from - 20 && e.t <= to + 5) score += EXTRA[e.type]!;
    if (score < bestScore) continue;
    bestScore = score;
    const ids = [...new Set(pile.flatMap((e) => [e.b, e.a]))].filter(isFighter).slice(0, 4);
    best = { from, to, ids, kos: pile.length };
  }
  return best;
}

/** Close enough for one camera (arena units, about a third of an arena). */
const NEAR = 4500;

/**
 * Where to point the camera at a moment. People can go down at the same time
 * at opposite ends of the floor, so this picks the biggest group that went
 * down close together, and who did it if they're near too. `at`: where
 * someone is as the moment ends, null for whatever isn't a person.
 */
export function spotlight(m: Moment, events: readonly BattleEvent[], at: (id: number) => { x: number; y: number } | null): { ids: number[]; kos: number } {
  const kos = events.filter((e) => e.type === 'ko' && e.t >= m.from && e.t <= m.to && at(e.b));
  let best: BattleEvent[] = [];
  let centre: { x: number; y: number } | null = null;
  const near = (id: number, c: { x: number; y: number }) => {
    const p = at(id);
    return !!p && Math.hypot(p.x - c.x, p.y - c.y) <= NEAR;
  };
  for (const e of kos) {
    const c = at(e.b)!;
    const group = kos.filter((o) => near(o.b, c));
    if (group.length > best.length) {
      best = group;
      centre = c;
    }
  }
  if (!centre) return { ids: m.ids, kos: m.kos };
  const c = centre;
  return { ids: [...new Set([...best.map((e) => e.b), ...best.map((e) => e.a).filter((id) => near(id, c))])], kos: best.length };
}
