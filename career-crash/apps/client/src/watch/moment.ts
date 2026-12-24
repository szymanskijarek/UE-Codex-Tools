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
