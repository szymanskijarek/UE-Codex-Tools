import { music, type StingId } from '../replay/music';

/**
 * Sound that means something (13 §6). A show in the corner or a hidden tab
 * makes three sounds you might look up for, and no others:
 * - `yours`: something for you (your country walks on, the boss is waiting);
 * - `big`: the big one is starting (an opening bell, a boss);
 * - `down`: somebody big went down.
 */
export type Cue = 'yours' | 'big' | 'down';

const STING: Record<Cue, StingId> = { yours: 'cueYours', big: 'cueBig', down: 'cueDown' };

/** Quiet after any cue, and before the same one again (ms). A cue that rings all day stops meaning anything. */
const GAP = 5000;
const REST: Record<Cue, number> = { yours: 20_000, big: 20_000, down: 25_000 };

export class CueDesk {
  private rangAt = new Map<Cue, number>();
  private lastAt = -Infinity;

  /** May this cue ring now? If so it counts as rung. */
  ring(cue: Cue, now: number): boolean {
    if (now - this.lastAt < GAP || now - (this.rangAt.get(cue) ?? -Infinity) < REST[cue]) return false;
    this.rangAt.set(cue, now);
    this.lastAt = now;
    return true;
  }
}

/** How loud a fight is in the background. */
export const BACKGROUND_LEVEL = 0.35;

/** A show's stings: as they are while you watch, only the three cues in the background, and nothing when muted. */
export class ShowSound {
  background = false;
  muted = true;
  private desk = new CueDesk();

  /** `sting` is what plays in front of you, `cue` what stands for it in the background (null: nothing does). */
  play(sting: StingId | null, cue: Cue | null): void {
    if (this.muted) return;
    if (!this.background) {
      if (sting) music.sting(sting);
    } else if (cue && this.desk.ring(cue, performance.now())) music.sting(STING[cue], true, true);
  }
}
