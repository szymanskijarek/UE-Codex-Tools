import type { Importance } from './feed';

/** Captions, not a feed (13 §6): how long a line holds the screen, in ms. */
export interface CaptionPace {
  /** Long enough to read before anything replaces it. */
  min: number;
  /** Then it goes, even if nothing else has happened. */
  max: number;
  /** The biggest news may cut in on a lesser line after this. */
  cutIn: number;
  /** A line still waiting after this is old news. */
  stale: number;
}

export const CAPTION_PACE: CaptionPace = { min: 5000, max: 8000, cutIn: 2000, stale: 6000 };

export interface Caption {
  text: string;
  importance: Importance;
  since: number;
}

/**
 * One line at a time for the corner window. While a line is up the best of
 * what comes in waits its turn: the bigger news, or the newer of two alike.
 */
export class CaptionDesk {
  private up: Caption | null = null;
  private next: Caption | null = null;

  constructor(readonly pace: CaptionPace = CAPTION_PACE) {}

  offer(text: string, importance: Importance, at: number): void {
    if (importance < 2) return;
    if (!this.next || at - this.next.since > this.pace.stale || importance >= this.next.importance) this.next = { text, importance, since: at };
  }

  /** The line to show now, or null for none. */
  at(now: number): Caption | null {
    if (this.next && now - this.next.since > this.pace.stale) this.next = null;
    const shownFor = this.up ? now - this.up.since : Infinity;
    const cutsIn = !!this.next && !!this.up && this.next.importance > this.up.importance && shownFor >= this.pace.cutIn;
    if (this.next && (shownFor >= this.pace.min || cutsIn)) {
      this.up = { ...this.next, since: now };
      this.next = null;
    } else if (shownFor >= this.pace.max) this.up = null;
    return this.up;
  }

  clear(): void {
    this.up = this.next = null;
  }
}
