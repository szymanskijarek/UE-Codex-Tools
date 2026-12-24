import { options } from 'preact';

/**
 * Timers for a tab nobody is looking at. Browsers stop animation frames in a
 * hidden tab and slow its timers to one a second, then one a minute. A
 * worker's timers and message ports aren't slowed, so "sound only" and the
 * corner window (13 §6) keep time with these.
 */

/** Call `cb` about every `ms`, hidden or not. Returns a stop function. */
export function every(ms: number, cb: () => void): () => void {
  try {
    const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${Math.round(ms)})`], { type: 'text/javascript' }));
    const w = new Worker(url);
    URL.revokeObjectURL(url);
    w.onmessage = cb;
    let id: ReturnType<typeof setInterval> | undefined;
    // Refused (a strict page policy): an ordinary timer, slower while hidden.
    w.onerror = () => {
      id ??= setInterval(cb, ms);
    };
    return () => {
      w.terminate();
      clearInterval(id);
    };
  } catch {
    // No workers here: an ordinary timer, slower while hidden.
    const id = setInterval(cb, ms);
    return () => clearInterval(id);
  }
}

const waiting: (() => void)[] = [];
const port = typeof MessageChannel === 'undefined' ? null : new MessageChannel();
if (port) {
  port.port1.onmessage = () => waiting.shift()?.();
  // Node (tests) would otherwise stay up for an open port.
  (port.port1 as unknown as { unref?: () => void }).unref?.();
}

/** Run `cb` as soon as the page has had a chance to breathe, like `setTimeout(cb, 0)` but never slowed. */
export function soon(cb: () => void): void {
  if (!port) {
    setTimeout(cb, 0);
    return;
  }
  waiting.push(cb);
  port.port2.postMessage(0);
}

// Preact runs effects after the next animation frame, which never comes in a hidden tab: the next
// candle or fight would wait for a slowed timer. Visible tabs keep Preact's own behaviour.
options.requestAnimationFrame = (cb) => {
  let ran = false;
  const run = () => {
    if (ran) return;
    ran = true;
    cb();
  };
  if (document.hidden) soon(run);
  else {
    requestAnimationFrame(() => setTimeout(run));
    setTimeout(run, 100);
  }
};
