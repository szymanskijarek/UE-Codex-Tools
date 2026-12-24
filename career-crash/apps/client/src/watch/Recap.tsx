import { useEffect, useRef, useState } from 'preact/hooks';
import type { BattleInput } from '@cc/sim';
import { ReplayPlayer } from '../replay/player';
import { BattleRenderer } from '../replay/renderer';
import { spotlight, type Moment } from './moment';

export interface RecapReplay {
  input: BattleInput;
  moment: Moment;
  /** Images beside the name tags (flags), as for `BattleRenderer.setBadges`. */
  badges?: Map<string, string>;
}

/** Run-up before the moment and time to enjoy it after (ticks). */
const BEFORE = 45;
const AFTER = 30;
const SLOW = 0.45;

/** One moment on a little stage of its own: the run-up, slow motion through the hit, then it stops. */
function MomentStage({ replay: { input, moment, badges } }: { replay: RecapReplay }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    let alive = true;
    const renderer = new BattleRenderer(input);
    void (async () => {
      if (badges) await renderer.setBadges(badges);
      // Closed while the flags were loading: there's nothing left to mount in.
      if (!alive || !host.current) return;
      await renderer.mount(host.current);
      if (!alive) return;
      renderer.sfx.muted = true;
      const player = new ReplayPlayer(input, { probe: false });
      if (!player.totalTicks) player.totalTicks = moment.to + AFTER;
      player.seek(moment.to);
      const { ids, kos } = spotlight(moment, player.world.events, (id) => {
        const e = player.world.byId.get(id);
        return e?.kind === 'char' ? e : null;
      });
      player.seek(Math.max(0, moment.from - BEFORE));
      player.drainEvents();
      renderer.setReplay(ids, '● WHILE YOU WERE WORKING', kos > 1 ? `${kos} AT ONCE` : '');
      let last = performance.now();
      const frame = (t: number) => {
        if (!alive) return;
        const dt = Math.min(100, Math.max(0, t - last));
        last = t;
        player.speed = player.tick >= moment.from - 6 && player.tick <= moment.to + 6 ? SLOW : 1;
        if (player.tick < moment.to + AFTER) player.advance(dt * renderer.timeScale());
        renderer.render(player, dt, player.drainEvents());
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    })();
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      renderer.destroy();
    };
  }, [input, moment]);
  return <div class="stage recap-stage" ref={host} />;
}

export interface RecapInfo {
  ms: number;
  lines: string[];
  replay?: RecapReplay;
}

/** "While you were working" (13 §6): three lines and one replay, not a log. */
export function Recap({ info, onClose }: { info: RecapInfo; onClose: () => void }) {
  const [playing, setPlaying] = useState(0);
  const mins = Math.round(info.ms / 60_000);
  return (
    <section class="recap" aria-label="While you were working">
      <header>
        <b>☕ While you were working</b>
        <small>{mins >= 90 ? `${Math.round(mins / 60)} hours` : `${mins} minutes`}</small>
        <button onClick={onClose} aria-label="Close">
          ✕
        </button>
      </header>
      <ul>
        {info.lines.slice(0, 3).map((l) => (
          <li>{l}</li>
        ))}
      </ul>
      {playing > 0 && info.replay && <MomentStage key={playing} replay={info.replay} />}
      {info.replay && (
        <button class="recap-play" onClick={() => setPlaying(playing + 1)}>
          {playing ? '↺ Again' : '▶ Show me the best bit'}
        </button>
      )}
    </section>
  );
}
