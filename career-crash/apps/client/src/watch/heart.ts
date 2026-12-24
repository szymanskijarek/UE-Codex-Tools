import { every } from './metronome';

/** `now`: this page's clock (ms). `shown`: someone can see the stage, so it's worth drawing. */
export type Beat = (now: number, shown: boolean) => void;

/** With no animation frame for this long (ms), nobody can see the stage. */
const UNSEEN_MS = 250;
/** How often the show moves on while it's only heard (ms). */
const SOUND_ONLY_MS = 100;

/**
 * What keeps a show going (13 §6). It beats with the animation frames of
 * whichever window holds the stage: the page, or the corner window, whose
 * frames keep coming while the page itself is hidden. With no frames at all
 * it carries on under a slow timer, but only while there's sound to hear;
 * unseen and silent, it rests.
 */
export class Heart {
  /** Is there anything to hear? Asked while nobody can see the stage. */
  audible: () => boolean = () => false;
  /** Least time between drawn beats (ms): the corner window doesn't need 60 a second. */
  minGap = 0;
  private beats = new Set<Beat>();
  private win: Window = window;
  private raf = 0;
  private lastFrame = 0;
  private stopSlow: (() => void) | null = null;

  add(beat: Beat): () => void {
    this.beats.add(beat);
    if (this.beats.size === 1) this.start();
    return () => {
      this.beats.delete(beat);
      if (!this.beats.size) this.stop();
    };
  }

  /** Like `setInterval`, but on this heart: on time while the show is on, and resting with it. */
  every(ms: number, cb: () => void): () => void {
    let at = performance.now();
    return this.add((now) => {
      if (now - at < ms) return;
      at = now;
      cb();
    });
  }

  /** Like `setTimeout`, but on this heart. */
  after(ms: number, cb: () => void): () => void {
    const stop = this.every(ms, () => {
      stop();
      cb();
    });
    return stop;
  }

  /** Beat with this window's animation frames from now on. */
  follow(win: Window): void {
    if (win === this.win) return;
    if (this.beats.size) this.win.cancelAnimationFrame(this.raf);
    this.win = win;
    if (this.beats.size) this.raf = win.requestAnimationFrame(this.frame);
  }

  private start(): void {
    this.lastFrame = performance.now();
    this.raf = this.win.requestAnimationFrame(this.frame);
    this.stopSlow = every(SOUND_ONLY_MS, this.slow);
  }

  private stop(): void {
    this.win.cancelAnimationFrame(this.raf);
    this.stopSlow?.();
    this.stopSlow = null;
  }

  private frame = (): void => {
    this.raf = this.win.requestAnimationFrame(this.frame);
    // The page's own clock: each window counts its frames from its own start.
    const now = performance.now();
    if (now - this.lastFrame < this.minGap) return;
    this.lastFrame = now;
    this.beat(now, true);
  };

  private slow = (): void => {
    const now = performance.now();
    if (now - this.lastFrame < UNSEEN_MS || !this.audible()) return;
    this.beat(now, false);
  };

  private beat(now: number, shown: boolean): void {
    for (const b of [...this.beats]) if (this.beats.has(b)) b(now, shown);
  }
}

/** The time a beat covers (ms): a hitch in the picture is skipped, a slow timer's longer steps are not. */
export const beatMs = (now: number, last: number, shown: boolean): number => Math.min(shown ? 100 : 1000, now - last);
