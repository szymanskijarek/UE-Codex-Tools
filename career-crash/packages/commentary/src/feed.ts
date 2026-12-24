/**
 * The feed desk (13 §2): decides what a floor that never stops says out loud.
 * A career fight is over in a minute, so its commentator can call everything;
 * a floor makes about 85 callable moments a minute and repeats itself all day.
 * The desk outlives the single fights: it keeps lines apart, lets the bigger
 * news jump the queue, and rests every joke before it may come round again.
 *
 * Time is in ticks on any clock that only moves forward. The caller supplies
 * it, so the desk stays deterministic.
 */
export type Importance = 1 | 2 | 3;

export interface FeedPace {
  /** Ticks after the last line before one of this importance may follow (0: never runs). */
  gap: Record<Importance, number>;
  /** Ticks before the same joke may come round again. */
  rest: number;
}

/** About a dozen lines a minute, and no joke more than six times an hour. */
export const FLOOR_PACE: FeedPace = { gap: { 1: 0, 2: 120, 3: 60 }, rest: 12_000 };

export class FeedDesk {
  private ranAt = new Map<string, number>();
  private lastAt = -Infinity;

  constructor(readonly pace: FeedPace = FLOOR_PACE) {}

  /** Is there room for a line of this importance right now? */
  hasRoom(importance: Importance, at: number): boolean {
    const gap = this.pace.gap[importance];
    return gap > 0 && at - this.lastAt >= gap;
  }

  isRested(joke: string, at: number): boolean {
    return at - (this.ranAt.get(joke) ?? -Infinity) >= this.pace.rest;
  }

  /** The first rested joke from `start` on (wrapping round), or −1 when the whole pool needs a rest. */
  pick(jokes: readonly string[], start: number, at: number): number {
    for (let i = 0; i < jokes.length; i++) {
      const idx = (start + i) % jokes.length;
      if (this.isRested(jokes[idx]!, at)) return idx;
    }
    return -1;
  }

  /** Note that a line went out. */
  ran(joke: string, at: number): void {
    this.ranAt.set(joke, at);
    this.lastAt = at;
  }

  /**
   * A line of the page's own ("BTC re-lists", "Recess!") from a pool, or null
   * if there is no room or nothing rested. News that `must` go out (the bells,
   * the viewer's own likes) always does, with the line rested longest.
   */
  say(pool: readonly string[] | undefined, start: number, at: number, importance: Importance, must = false): string | null {
    if (!pool?.length) return null;
    if (!must && !this.hasRoom(importance, at)) return null;
    let idx = this.pick(pool, start, at);
    if (idx < 0) {
      if (!must) return null;
      idx = pool.reduce((best, line, i) => (this.ranAt.get(line)! < this.ranAt.get(pool[best]!)! ? i : best), 0);
    }
    this.ran(pool[idx]!, at);
    return pool[idx]!;
  }
}
