import { render, type ComponentChildren } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { CaptionDesk } from '@cc/commentary';
import { cornerKind, openCorner, type Corner } from './corner';
import { Heart } from './heart';
import './watch.css';

/** The corner window doesn't need 60 frames a second: about 30, for the battery's sake. */
const CORNER_GAP_MS = 28;
/** Away this long, and there's something to catch up on (13 §6). */
const AWAY_MS = 10 * 60_000;

export interface Watch {
  /** The stage itself: renderers mount in here, wherever it is. */
  stage: HTMLDivElement;
  /** Its place on the page. */
  slot: (el: HTMLElement | null) => void;
  heart: Heart;
  captions: CaptionDesk;
  corner: Corner | null;
  open: () => void;
  close: () => void;
}

/** A show that can leave its page: a stage, the heart that drives it and the corner it can move to. */
export function useWatch(o: { title: string; theme: string; stageClass: string }): Watch {
  const stage = useMemo(() => {
    const el = document.createElement('div');
    el.className = o.stageClass;
    return el;
  }, []);
  const heart = useMemo(() => new Heart(), []);
  const captions = useMemo(() => new CaptionDesk(), []);
  const [corner, setCorner] = useState<Corner | null>(null);
  const cornerRef = useRef<Corner | null>(null);
  const slotRef = useRef<HTMLElement | null>(null);
  const opening = useRef(false);

  // The stage is moved by hand, so Preact must never see it as a child: the slot stays empty as far as it knows.
  const slot = useCallback((el: HTMLElement | null) => {
    slotRef.current = el;
    if (el && !cornerRef.current) el.appendChild(stage);
  }, []);
  const settle = (c: Corner | null) => {
    cornerRef.current = c;
    (c?.stage ?? slotRef.current)?.appendChild(stage);
    heart.minGap = c ? CORNER_GAP_MS : 0;
    heart.follow(c && c.kind !== 'full' ? c.win : window);
    setCorner(c);
  };
  const open = async () => {
    if (cornerRef.current || opening.current) return;
    opening.current = true;
    try {
      const c = await openCorner(o.title, o.theme, () => settle(null));
      // Left the page while the window was opening.
      if (slotRef.current) settle(c);
      else c.close();
    } finally {
      opening.current = false;
    }
  };
  useEffect(() => () => cornerRef.current?.close(), []);
  return { stage, slot, heart, captions, corner, open: () => void open(), close: () => cornerRef.current?.close() };
}

/** The stage's place on the page, with a note there while it's in the corner. */
export function StageSlot({ watch }: { watch: Watch }) {
  return (
    <>
      <div class="stage-slot" ref={watch.slot} />
      {watch.corner && watch.corner.kind !== 'full' && (
        <div class="stage-away">
          <b>📌 Playing in the corner</b>
          <small>Go and do something useful. It'll ring if you should look up.</small>
          <button onClick={watch.close}>Bring it back</button>
        </div>
      )}
    </>
  );
}

const LABEL = { pip: ['📌', 'Keep it in the corner while you work'], window: ['📌', 'Keep it in a small window while you work'], full: ['⛶', 'Full screen'] } as const;

export function CornerButton({ watch, look = 'ghost small' }: { watch: Watch; look?: string }) {
  const [icon, title] = LABEL[cornerKind()];
  return (
    <button class={`${look} corner-btn${watch.corner ? ' on' : ''}`} onClick={watch.corner ? watch.close : watch.open} title={title} aria-label={title} aria-pressed={!!watch.corner}>
      {icon}
    </button>
  );
}

/** Render into an element in another window. (Preact's own portals need its React layer, which changes how events work.) */
function Into({ el, children }: { el: HTMLElement; children: ComponentChildren }) {
  useLayoutEffect(() => render(<>{children}</>, el));
  useLayoutEffect(() => () => render(null, el), [el]);
  return null;
}

export interface CornerProps {
  watch: Watch;
  /** Two words or so on the caption strip: what kind of moment this is. */
  tag: string;
  /** Top right: where we are and how long is left. */
  head: string;
  /** Who's winning: shown whenever nothing has just happened. */
  line: ComponentChildren;
  muted: boolean;
  onSound: () => void;
  /** Something to decide, if there is anything. */
  children?: ComponentChildren;
}

/** The corner's own layout (13 §6): the stage, one caption line, and at most one thing to decide. */
export function CornerView({ watch, tag, head, line, muted, onSound, children }: CornerProps) {
  const c = watch.corner;
  if (!c) return null;
  const caption = watch.captions.at(performance.now());
  return (
    <Into el={c.ui}>
      <div class="corner-top">
        <span class="corner-head">{head}</span>
        <button onClick={onSound} aria-label={muted ? 'Sound on' : 'Sound off'}>
          {muted ? '🔇' : '🔊'}
        </button>
        {c.kind === 'full' && (
          <button onClick={c.close} aria-label="Close">
            ✕
          </button>
        )}
      </div>
      <div class={`corner-line${caption ? ` imp${caption.importance}` : ''}`} aria-live="polite">
        <b>{tag}</b>
        <span key={caption?.since ?? 0}>{caption?.text ?? line}</span>
      </div>
      {children && <div class="corner-ask">{children}</div>}
    </Into>
  );
}

/**
 * Calls `onBack` when the viewer returns after ten minutes or more with the
 * tab hidden or the show in the corner. Nothing is measured or kept beyond that.
 */
export function useAway(inCorner: boolean, onBack: (leftAt: number, ms: number) => void): void {
  const leftAt = useRef<number | null>(null);
  const back = useRef(onBack);
  back.current = onBack;
  useEffect(() => {
    const look = () => {
      const away = document.hidden || inCorner;
      if (away) leftAt.current ??= Date.now();
      else if (leftAt.current !== null) {
        const from = leftAt.current;
        leftAt.current = null;
        if (Date.now() - from >= AWAY_MS) back.current(from, Date.now() - from);
      }
    };
    look();
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, [inCorner]);
}
