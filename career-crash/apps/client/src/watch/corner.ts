/**
 * Where a show can go when it leaves its page (13 §6): a small always-on-top
 * window (Document Picture-in-Picture: Chrome, Edge, Firefox 151+), a small
 * ordinary window where that's missing (Safari), or the whole screen on a phone.
 */
export type CornerKind = 'pip' | 'window' | 'full';

export interface Corner {
  kind: CornerKind;
  win: Window;
  /** The stage goes in here. */
  stage: HTMLElement;
  /** And the captions and buttons in here, over and under it. */
  ui: HTMLElement;
  close(): void;
}

interface PipApi {
  requestWindow(o: { width: number; height: number }): Promise<Window>;
}

const SIZE = { width: 440, height: 340 };

const pipApi = (): PipApi | undefined => (window as unknown as { documentPictureInPicture?: PipApi }).documentPictureInPicture;

/** What the corner button will do on this device. */
export function cornerKind(): CornerKind {
  if (pipApi()) return 'pip';
  return window.matchMedia('(pointer: coarse)').matches ? 'full' : 'window';
}

/** The page's styles, in the other window too. */
function dress(doc: Document, title: string): void {
  doc.title = title;
  doc.documentElement.lang = 'en';
  for (const n of document.querySelectorAll<HTMLElement>('link[rel="stylesheet"], style')) {
    const copy = doc.importNode(n, true);
    if (n instanceof HTMLLinkElement) (copy as HTMLLinkElement).href = n.href;
    doc.head.appendChild(copy);
  }
  doc.body.className = 'corner-body';
}

/** Open the corner; call from a click. `onClose` runs once, however it closes, while the stage can still be moved out. */
export async function openCorner(title: string, theme: string, onClose: () => void): Promise<Corner> {
  let kind = cornerKind();
  let win: Window = window;
  if (kind === 'pip') {
    try {
      win = await pipApi()!.requestWindow(SIZE);
    } catch {
      kind = 'full';
    }
  } else if (kind === 'window') {
    const { availWidth: w, availHeight: h } = window.screen;
    const popup = window.open('', 'career-crash-corner', `popup=yes,width=${SIZE.width},height=${SIZE.height},left=${w - SIZE.width - 24},top=${h - SIZE.height - 60}`);
    if (popup) win = popup;
    else kind = 'full';
  }

  const doc = win.document;
  const root = doc.createElement('div');
  root.className = `corner corner-${kind} ${theme}`;
  const stage = doc.createElement('div');
  stage.className = 'corner-stage';
  const ui = doc.createElement('div');
  ui.className = 'corner-ui';
  root.appendChild(stage);
  root.appendChild(ui);

  let open = true;
  const closed = () => {
    if (!open) return;
    open = false;
    window.removeEventListener('pagehide', shut);
    document.removeEventListener('fullscreenchange', left);
    onClose();
    root.remove();
  };
  const shut = () => {
    closed();
    if (kind !== 'full') win.close();
    else if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  };
  /** Left full screen with the phone's own gesture. */
  const left = () => {
    if (!document.fullscreenElement) closed();
  };

  if (kind === 'full') {
    document.body.appendChild(root);
    // iPhones have no full screen for pages: there it covers the page instead.
    void root.requestFullscreen?.().then(() => document.addEventListener('fullscreenchange', left)).catch(() => {});
  } else {
    doc.body.replaceChildren(root);
    dress(doc, title);
    win.addEventListener('pagehide', closed);
    window.addEventListener('pagehide', shut);
  }
  return { kind, win, stage, ui, close: shut };
}
