import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { FeedDesk, LiveCommentator, type Importance } from '@cc/commentary';
import { bundle } from '@cc/content';
import {
  addStandings,
  candleInput,
  castMember,
  emptyStandings,
  floorClock,
  marketMood,
  scoreField,
  tallyCandle,
  type FloorClock,
  type ScoredCoin,
  type Standing,
} from '@cc/game-rules';
import { TICKS_PER_SECOND, type BattleEvent } from '@cc/sim';
import { ReplayPlayer } from '../replay/player';
import { BattleRenderer } from '../replay/renderer';
import { music } from '../replay/music';
import { keepAwake } from '../wake-lock';
import { BACKGROUND_LEVEL, ShowSound } from '../watch/cues';
import { beatMs } from '../watch/heart';
import { liveLine } from '../watch/lines';
import { bestMoment, type Moment } from '../watch/moment';
import { Recap, type RecapInfo } from '../watch/Recap';
import { CornerButton, CornerView, StageSlot, useAway, useWatch } from '../watch/Watch';
import { Portrait } from '../ui/components';
import frameUrl from './ticker-frame.webp';
import logoUrl from './logo.webp';
import { listHours, loadFeed, type LoadedFeed } from './feed';
import { fightersOf, tallyPastCandles } from './past';

const DEF = bundle.markets.find((m) => m.id === 'market.crypto')!;
const FEED_MAX = 30;
/** How long the LIQUIDATED moment holds the screen. */
const LIQUIDATION_MS = 2600;
/** Behind the wall clock by more than this (ticks): play a little faster to catch up; far more, jump. */
const DRIFT_SOFT = 10;
const DRIFT_HARD = 120;

/**
 * Viewer's clock. `?t=2026-10-05T14:37:00Z` pins the floor to another moment
 * (screenshots, checking a past hour); the clock then runs on from there.
 */
const CLOCK_OFFSET = (() => {
  const t = new URLSearchParams(window.location.search).get('t');
  const at = t ? Date.parse(t) : NaN;
  return Number.isFinite(at) ? at - Date.now() : 0;
})();
const now = () => Date.now() + CLOCK_OFFSET;

interface FeedLine {
  key: number;
  text: string;
  kind: string;
}

interface Past {
  hour: string;
  rows: Map<number, Standing[]>;
  best: Map<number, Moment | null>;
}
const NO_PAST: Past = { hour: '', rows: new Map(), best: new Map() };

interface Liquidation {
  sym: string;
  name: string;
  by: string;
  until: number;
}

/** The feed desk's clock: the viewer's, in ticks. */
const deskNow = () => Math.floor((now() * TICKS_PER_SECOND) / 1000);

const pct = (bp: number) => `${bp > 0 ? '+' : ''}${(bp / 100).toFixed(2)}%`;

function Spark({ points, up }: { points?: number[]; up: boolean }) {
  if (!points || points.length < 2) return null;
  const lo = Math.min(...points);
  const hi = Math.max(...points);
  const span = hi - lo || 1;
  const d = points.map((p, i) => `${((i / (points.length - 1)) * 60).toFixed(1)},${(18 - ((p - lo) / span) * 16).toFixed(1)}`).join(' ');
  return (
    <svg class="cb-spark" viewBox="0 0 60 20" aria-hidden="true">
      <polyline points={d} fill="none" stroke={up ? 'var(--cb-up)' : 'var(--cb-down)'} stroke-width="1.6" stroke-linejoin="round" />
    </svg>
  );
}

export function Floor() {
  const watch = useWatch({ title: 'Crypto Bros', theme: 'corner-crypto', stageClass: 'stage cb-stage' });
  const cornerRef = useRef(watch.corner);
  cornerRef.current = watch.corner;
  /** Stings in front of you, the three cues in the background (13 §6). */
  const sound = useMemo(() => new ShowSound(), []);
  const [clock, setClock] = useState<FloorClock>(() => floorClock(DEF, now()));
  const [feed, setFeed] = useState<LoadedFeed | null>(null);
  const [lines, setLines] = useState<FeedLine[]>([]);
  /** The hour's finished candles: standings, and the moment worth seeing again. */
  const [past, setPast] = useState<Past>(NO_PAST);
  const [liq, setLiq] = useState<Liquidation | null>(null);
  const [muted, setMuted] = useState(true);
  const [follow, setFollow] = useState<string | null>(null);
  const [, setFrame] = useState(0);
  const playerRef = useRef<ReplayPlayer | null>(null);
  const rendererRef = useRef<BattleRenderer | null>(null);
  const keyRef = useRef(0);
  const followRef = useRef<string | null>(null);
  followRef.current = follow;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  /** The hour's standings right now (read by the render loop at the Closing Bell). */
  const closingRef = useRef<() => Standing[]>(() => []);

  /** What gets said, and how often (13 §2): one desk for as long as the page is open. */
  const desk = useMemo(() => new FeedDesk(), []);

  const push = (text: string, kind: string, importance: Importance) => {
    watch.captions.offer(text, importance, performance.now());
    setLines((l) => [{ key: keyRef.current++, text, kind }, ...l].slice(0, FEED_MAX));
  };
  /** A line of the page's own. Unless it `must` go out, the desk may have no room for it. */
  const say = (pool: string, vars: Record<string, string | number>, kind: string, must = true) => {
    const list = bundle.live[pool] ?? [];
    const line = desk.say(list, Math.floor(Math.random() * list.length), deskNow(), 2, must);
    if (line) push(line.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? '')), kind, must ? 3 : 2);
  };

  // The hour's snapshot; fetched again when the hour turns.
  useEffect(() => {
    let alive = true;
    void loadFeed(clock.hour).then((f) => alive && setFeed(f));
    return () => {
      alive = false;
    };
  }, [clock.hour]);

  // Hours on file for Rewind.
  const [hours, setHours] = useState<string[]>([]);
  useEffect(() => {
    void listHours().then(setHours);
  }, [clock.hour]);

  // The wall clock, a few times a second (the floor itself runs per frame).
  useEffect(() => {
    const stop = watch.heart.every(250, () => {
      setClock((c) => {
        const n = floorClock(DEF, now());
        return n.candle !== c.candle || n.hour !== c.hour || n.breaker !== c.breaker || n.opening !== c.opening || n.closing !== c.closing || Math.floor(n.tick / 20) !== Math.floor(c.tick / 20) ? n : c;
      });
    });
    keepAwake(true);
    return () => {
      stop();
      keepAwake(false);
    };
  }, []);

  const snapshot = feed && feed.snapshot.hour === clock.hour ? feed.snapshot : null;
  const scored: ScoredCoin[] = useMemo(() => (snapshot ? scoreField(DEF, snapshot.coins) : []), [snapshot]);
  const symbols = useMemo(() => scored.map((c) => c.symbol.toUpperCase()), [scored]);
  const mood = snapshot ? marketMood(DEF, snapshot.coins) : 0;

  // Earlier candles of this hour, worked out in the background: only those that didn't play out on this page.
  const pastRef = useRef(past);
  pastRef.current = past;
  const file = (hour: string, c: number, rows: Standing[], best: Moment | null) =>
    setPast((p) => {
      const old = p.hour === hour ? p : NO_PAST;
      return { hour, rows: new Map(old.rows).set(c, rows), best: new Map(old.best).set(c, best) };
    });
  useEffect(() => {
    if (!snapshot) return;
    const known = pastRef.current.hour === clock.hour ? pastRef.current.rows : NO_PAST.rows;
    const todo = Array.from({ length: clock.candle }, (_, c) => c).filter((c) => !known.has(c));
    if (todo.length) return tallyPastCandles(DEF, snapshot, todo, (c, rows, best) => file(clock.hour, c, rows, best));
  }, [snapshot, clock.candle]);

  // The current candle: catch up to the wall clock, then play along with it.
  useEffect(() => {
    if (!snapshot || !watch.stage.isConnected) return;
    const input = candleInput(bundle, DEF, snapshot, clock.candle);
    const t0 = performance.now();
    const player = new ReplayPlayer(input, { probe: false });
    // The floor's song follows the hour: a green market parties, a red one sulks.
    const song = marketMood(DEF, snapshot.coins) < 0 ? 'trading-floor-bear' : 'trading-floor';
    const startAt = Math.min(floorClock(DEF, now()).tick, input.endless!.ticks);
    player.seek(startAt);
    player.drainEvents();
    const catchUpMs = performance.now() - t0;
    console.info(`[cryptobro] candle ${clock.candle + 1}: caught up ${startAt} ticks in ${catchUpMs.toFixed(0)} ms`);
    playerRef.current = player;
    const commentator = new LiveCommentator(bundle, input, desk, deskNow() - startAt);
    commentator.consume(player.world.events, player.world.events, true);
    const renderer = new BattleRenderer(input);
    rendererRef.current = renderer;
    renderer.sfx.setMuted(mutedRef.current);
    const symOf = (entityId: number) => input.teams[player.world.byId.get(entityId)?.team ?? -1]?.playerId ?? '';
    const nameOf = (entityId: number) => player.world.byId.get(entityId)?.name ?? 'someone';
    sound.background = !!cornerRef.current || document.hidden;
    if (startAt < 40) {
      if (clock.candle === 0) {
        const byChange = [...scored].sort((a, b) => b.changeBp - a.changeBp);
        say('market_opening', { up: byChange[0]?.symbol.toUpperCase() ?? '', down: byChange[byChange.length - 1]?.symbol.toUpperCase() ?? '' }, 'open');
        sound.play('start', 'big');
      } else say('market_open', { v: clock.candle + 1, sym: symbols[0] ?? '' }, 'open');
    }
    renderer.drivenBy(watch.stage);
    let stopBeat = () => {};
    let last = performance.now();
    let alive = true;
    let liqUntil = 0;
    let breakerSaid = player.done;
    let lastUi = 0;
    let followed: string | null = null;
    void renderer.mount(watch.stage).then(() => {
      if (!alive) return;
      const loop = (t: number, shown: boolean) => {
        const dt = beatMs(t, last, shown);
        last = t;
        sound.background = !!cornerRef.current || !shown;
        renderer.sfx.setLevel(sound.background ? BACKGROUND_LEVEL : 1);
        renderer.calm = !!cornerRef.current;
        const c = floorClock(DEF, now());
        const target = Math.min(c.tick, input.endless!.ticks);
        const behind = target - player.tick;
        if (behind > DRIFT_HARD) player.seek(target - 4);
        player.speed = behind > DRIFT_SOFT ? 1.2 : behind < -DRIFT_SOFT ? 0.85 : 1;
        const hold = t < liqUntil;
        const flow = hold ? 0.12 : renderer.timeScale();
        player.advance(dt * flow);
        const events: BattleEvent[] = player.drainEvents();
        renderer.render(player, flow ? dt : dt * 0.1, events);
        if (shown) renderer.paint();
        if (events.length) {
          for (const l of commentator.consume(events, player.world.events)) push(l.text, l.kind, l.importance);
          for (const e of events) {
            if (e.type === 'relist') {
              const mine = symOf(e.a) === followRef.current;
              say('market_relist', { sym: symOf(e.a), name: nameOf(e.a), v: e.v + 1 }, 'relist', mine);
              if (mine) sound.play(null, 'yours');
            } else if (e.type === 'liquidated') {
              const sym = symOf(e.b);
              const by = e.a >= 0 && player.world.byId.get(e.a)?.kind === 'char' ? `${nameOf(e.a)} (${symOf(e.a)})` : 'the market';
              say('market_liquidated', { sym, name: nameOf(e.b), by }, 'liquidated');
              liqUntil = t + LIQUIDATION_MS;
              setLiq({ sym, name: nameOf(e.b), by, until: Date.now() + LIQUIDATION_MS });
              renderer.hitStop(450, 0.9);
              renderer.setReplay([e.b, ...(e.a >= 0 ? [e.a] : [])], '💥 LIQUIDATED', `${sym} · MARGIN CALL`, 0.6);
              sound.play('ko', 'down');
            }
          }
        }
        if (liqUntil && t >= liqUntil) {
          liqUntil = 0;
          followed = null;
          renderer.setReplay(null);
          setLiq(null);
        }
        if (player.done && !breakerSaid) {
          breakerSaid = true;
          const fighters = fightersOf(player.world, symbols.length);
          const rows = tallyCandle(DEF, symbols, player.world.events, fighters).sort((a, b) => b.points - a.points);
          file(clock.hour, clock.candle, rows, bestMoment(player.world.events, (id) => fighters.some((f) => f.id === id)));
          if (clock.candle === clock.candles - 1) {
            // The Closing Bell: the hour's table is the earlier candles plus this one.
            const hourRows = closingRef.current();
            say('market_closing', { sym: hourRows[0]?.symbol ?? '', loser: hourRows[hourRows.length - 1]?.symbol ?? '' }, 'breaker');
            sound.play('win', 'big');
          } else {
            say('market_breaker', { sym: rows[0]?.symbol ?? '' }, 'breaker');
            sound.play('crash', null);
          }
        }
        // Follow one contender with the camera (tap in the ticker).
        const f = followRef.current;
        if (!hold && f !== followed) {
          followed = f;
          const ent = f ? player.world.entities.find((e) => e.kind === 'char' && e.summonOf < 0 && input.teams[e.team]?.playerId === f) : undefined;
          renderer.setReplay(ent ? [ent.id] : null, `👀 ${f}`, ent?.name ?? '', 1);
        }
        if (!mutedRef.current && !player.done) music.play(song);
        if (t - lastUi > 250) {
          lastUi = t;
          setFrame((n) => n + 1);
        }
      };
      stopBeat = watch.heart.add(loop);
    });
    return () => {
      alive = false;
      stopBeat();
      renderer.destroy();
      rendererRef.current = null;
      playerRef.current = null;
    };
  }, [snapshot, clock.candle]);

  const player = playerRef.current;
  const live = player ? tallyCandle(DEF, symbols, player.world.events, fightersOf(player.world, symbols.length)) : emptyStandings(symbols);
  const pastRows = past.hour === clock.hour ? past.rows : NO_PAST.rows;
  let hour = emptyStandings(symbols);
  for (let c = 0; c < clock.candle; c++) {
    const rows = pastRows.get(c);
    if (rows) hour = addStandings(DEF, hour, rows);
  }
  const counting = Array.from({ length: clock.candle }, (_, c) => c).some((c) => !pastRows.has(c));
  const table = hour.map((h) => {
    const l = live.find((r) => r.symbol === h.symbol)!;
    return { ...h, points: h.points + l.points, kos: h.kos + l.kos, liquidations: h.liquidations + l.liquidations };
  });
  table.sort((a, b) => b.points - a.points || a.symbol.localeCompare(b.symbol));
  closingRef.current = () => table;
  const mktRank = new Map([...scored].sort((a, b) => b.score - a.score).map((c, i) => [c.symbol.toUpperCase(), i + 1]));
  const winnerOf = (c: number) => {
    const rows = pastRows.get(c);
    if (!rows) return null;
    return [...rows].sort((a, b) => b.points - a.points)[0]?.symbol ?? null;
  };
  const colorOf = (sym: string) => castMember(DEF, sym).art.color;
  const secsLeft = clock.breaker || clock.closing ? 0 : Math.max(0, Math.ceil((clock.fightTicks - clock.tick) / TICKS_PER_SECOND));
  const rewinding = CLOCK_OFFSET !== 0;
  const pickHour = (h: string) => {
    const u = new URL(window.location.href);
    if (h) u.searchParams.set('t', `${h}:00:01Z`);
    else u.searchParams.delete('t');
    window.location.href = u.toString();
  };
  const hourLabel = `${clock.hour.slice(11, 13)}:00–${String((Number(clock.hour.slice(11, 13)) + 1) % 24).padStart(2, '0')}:00\u00a0UTC`;

  // "While you were working" (13 §6): told once the hour's earlier candles are counted.
  const [backFrom, setBackFrom] = useState<{ since: number; ms: number } | null>(null);
  const [recap, setRecap] = useState<RecapInfo | null>(null);
  useAway(!!watch.corner, (leftAt, ms) => setBackFrom({ since: leftAt + CLOCK_OFFSET, ms }));
  useEffect(() => {
    if (!backFrom || counting || !snapshot || !table.length || clock.candle === 0) return;
    setBackFrom(null);
    // The candles missed, as far as this hour goes.
    const start = Date.parse(`${clock.hour}:00:00Z`);
    const missed = [...pastRows.keys()].filter((c) => c < clock.candle && start + (c + 1) * (3_600_000 / clock.candles) > backFrom.since);
    const lines = [liveLine('away_market_leader', { sym: table[0]!.symbol, pts: table[0]!.points, last: table[table.length - 1]!.symbol })];
    if (follow) {
      const rank = table.findIndex((r) => r.symbol === follow);
      lines.push(liveLine('away_market_follow', { sym: follow, rank: rank + 1, pts: table[rank]?.points ?? 0 }));
    }
    const wins = new Map<string, number>();
    for (const c of missed) wins.set(winnerOf(c) ?? '', (wins.get(winnerOf(c) ?? '') ?? 0) + 1);
    const [best] = [...wins].sort((a, b) => b[1] - a[1]);
    if (best && best[1] > 1) lines.push(liveLine('away_market_candles', { sym: best[0], n: best[1], m: missed.length }));
    const rekt = [...table].sort((a, b) => b.liquidations - a.liquidations)[0]!;
    if (rekt.liquidations > 1) lines.push(liveLine('away_market_rekt', { sym: rekt.symbol, n: rekt.liquidations }));
    const pick = missed.filter((c) => past.best.get(c)).sort((a, b) => past.best.get(b)!.kos - past.best.get(a)!.kos)[0];
    setRecap({ ms: backFrom.ms, lines: lines.slice(0, 3), ...(pick !== undefined ? { replay: { input: candleInput(bundle, DEF, snapshot, pick), moment: past.best.get(pick)! } } : {}) });
  });

  watch.heart.audible = () => !mutedRef.current;
  sound.muted = muted;
  const secs = `${Math.floor(secsLeft / 60)}:${String(secsLeft % 60).padStart(2, '0')}`;
  const toggleSound = () => {
    const m = !muted;
    setMuted(m);
    rendererRef.current?.sfx.setMuted(m);
    music.unlock();
    if (m) music.finish(400);
  };

  return (
    <main class="cb-page">
      <header class="cb-head">
        <a class="cb-brand" href="/" title="Career Crash">
          <img class="cb-logo" src={logoUrl} alt="" width={40} height={40} />
          <span>
            <b>Crypto Bros</b>
            <small>by Career Crash</small>
          </span>
        </a>
        <div class="cb-clock">
          <b>{hourLabel}</b>
          <small>
            {rewinding && <span class="cb-rewind-tag">⏪ Rewind · </span>}
            Candle {clock.candle + 1}/{clock.candles} · {clock.closing ? 'closing bell' : clock.breaker ? 'trading halted' : `${secs} left`}
            <span class="cb-mood"> · market {pct(mood)}</span>
          </small>
        </div>
        {(hours.length > 1 || rewinding) && (
          <select class="cb-rewind" aria-label="Rewind to an earlier hour" value={rewinding ? clock.hour : ''} onChange={(e) => pickHour((e.target as HTMLSelectElement).value)}>
            <option value="">● Live</option>
            {[...new Set([...hours, ...(rewinding ? [clock.hour] : [])])]
              .sort()
              .reverse()
              .map((h) => (
                <option value={h}>
                  ⏪ {h.slice(5, 10)} {h.slice(11, 13)}:00 UTC
                </option>
              ))}
          </select>
        )}
        <CornerButton watch={watch} />
        <button class="ghost small" onClick={toggleSound} aria-label={muted ? 'Sound on' : 'Sound off'}>
          {muted ? '🔇' : '🔊'}
        </button>
      </header>
      <CornerView
        watch={watch}
        tag={clock.closing || clock.opening ? 'Bell' : clock.breaker ? 'Halted' : clock.candle === clock.candles - 1 ? 'Last candle' : 'Live'}
        head={`Candle ${clock.candle + 1}/${clock.candles} · ${clock.closing ? 'closing bell' : clock.breaker ? 'halted' : secs}`}
        line={table.slice(0, 3).map((r, i) => (
          <>
            {i > 0 && ' · '}
            {i + 1}. <b style={{ color: colorOf(r.symbol) }}>{r.symbol}</b> {r.points}
          </>
        ))}
        muted={muted}
        onSound={toggleSound}
      />
      {recap && <Recap info={recap} onClose={() => setRecap(null)} />}

      <div class="cb-ticker" role="list">
        {scored.map((c) => {
          const sym = c.symbol.toUpperCase();
          const m = castMember(DEF, sym);
          const ent = player?.world.entities.find((e) => e.kind === 'char' && e.summonOf < 0 && player.input.teams[e.team]?.playerId === sym);
          const hpBp = ent && ent.maxHp ? Math.round((ent.hp * 100) / ent.maxHp) : 100;
          const out = ent?.state === 'ko';
          return (
            <button role="listitem" class={`cb-coin${follow === sym ? ' on' : ''}${out ? ' out' : ''}`} style={{ '--c': m.art.color }} onClick={() => setFollow(follow === sym ? null : sym)} title={`${m.name} · ${bundle.locale[`${m.persona}.name`] ?? ''}`}>
              <span class="cb-coin-top">
                <span class="cb-face" style={{ backgroundImage: `url(${frameUrl})` }}>
                  {/* Their face reacts to the market: shouting when pumping, shocked when leveraged, hurt when delisted. */}
                  <Portrait c={{ careers: [m.career], appearance: ent?.snap?.appearance ?? { skin: '#e0ac69', hair: '#3b2a1a', hairStyle: 0 }, persona: m.persona }} size={30} mood={out ? 'hurt' : c.leveraged ? 'surprised' : c.pumping ? 'angry' : 'neutral'} />
                </span>
                <b>{sym}</b>
                {c.leveraged && <span class="cb-badge lev">100×</span>}
                {c.pumping && <span class="cb-badge">🚀</span>}
              </span>
              <span class={`cb-chg ${c.changeBp >= 0 ? 'up' : 'down'}`}>{pct(c.changeBp)}</span>
              <Spark points={c.spark} up={(c.change24Bp ?? c.changeBp) >= 0} />
              <span class="cb-hp">
                <i style={{ width: `${out ? 0 : hpBp}%` }} />
              </span>
              <small class="cb-name">{out ? 'delisted' : m.name}</small>
            </button>
          );
        })}
      </div>

      <div class="cb-body">
        <div class="cb-stage-wrap">
          <StageSlot watch={watch} />
          {clock.opening && snapshot && (
            <div class="cb-overlay opening">
              <b>🔔 OPENING BELL</b>
              <div class="cb-placards">
                {[...scored]
                  .sort((a, b) => b.changeBp - a.changeBp)
                  .map((c) => (
                    <span class={`cb-placard ${c.changeBp >= 0 ? 'up' : 'down'}`} style={{ '--c': colorOf(c.symbol) }}>
                      <b>{c.symbol.toUpperCase()}</b> {pct(c.changeBp)} {c.pumping ? '🚀' : c.leveraged ? '💀' : c.changeBp >= 0 ? '📈' : '📉'}
                    </span>
                  ))}
              </div>
            </div>
          )}
          {clock.closing && (
            <div class="cb-overlay closing">
              <b>🔔 CLOSING BELL</b>
              <ol class="cb-podium">
                {table.slice(0, 3).map((r, i) => (
                  <li style={{ '--c': colorOf(r.symbol) }}>
                    <span>{['🥇', '🥈', '🥉'][i]}</span> <b>{r.symbol}</b> {castMember(DEF, r.symbol).name} · {r.points} pts
                  </li>
                ))}
              </ol>
              {table.length > 0 && (
                <small>
                  🔔 {castMember(DEF, table[0]!.symbol).name} rings the bell · 🪧 {castMember(DEF, table[table.length - 1]!.symbol).name} ({table[table.length - 1]!.symbol}) will work for gas
                </small>
              )}
              <small>Next hour's bros in {Math.ceil(clock.msToNext / 1000)}s</small>
            </div>
          )}
          {feed?.delayed && !clock.opening && <div class="cb-delayed">📡 Market data delayed: last hour's bros are still fighting.</div>}
          {clock.breaker && (
            <div class="cb-overlay breaker">
              <b>⛔ TRADING HALTED</b>
              <small>Circuit breaker · next candle in {Math.ceil(clock.msToNext / 1000)}s</small>
            </div>
          )}
          {liq && (
            <div class="cb-overlay liq">
              <small>
                {liq.name.includes(liq.sym) ? liq.name : `${liq.name} (${liq.sym})`} · by {liq.by}
              </small>
            </div>
          )}
          {!snapshot && <div class="cb-overlay">Opening the market…</div>}
        </div>

        <aside class="cb-side">
          <section class="cb-card">
            <h2>
              This hour <small class="muted">{counting ? 'counting earlier candles…' : 'market share points'}</small>
            </h2>
            <ol class="cb-table">
              {table.map((r, i) => (
                <li style={{ '--c': colorOf(r.symbol) }}>
                  <span class="cb-rank">{i + 1}</span>
                  <b>{r.symbol}</b>
                  <span class="cb-pts">{r.points}</span>
                  <small class="muted">
                    {r.kos} KO{r.liquidations ? ` · ${r.liquidations} 💥` : ''} · mkt #{mktRank.get(r.symbol)}
                  </small>
                </li>
              ))}
            </ol>
            <div class="cb-candles" aria-label="Candles this hour">
              {Array.from({ length: clock.candles }, (_, c) => {
                const w = winnerOf(c);
                return <span class={`cb-candle${c === clock.candle ? ' now' : ''}${c < clock.candle ? ' done' : ''}`} style={w ? { background: colorOf(w) } : undefined} title={w ? `Candle ${c + 1}: ${w}` : `Candle ${c + 1}`} />;
              })}
            </div>
          </section>
          <section class="cb-card cb-feed">
            <h2>Floor feed</h2>
            <ul>
              {lines.map((l) => (
                <li key={l.key} class={`k-${l.kind}`}>
                  {l.text}
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>

      <footer class="cb-foot">
        <b>Not financial advice. Not advice of any kind.</b> Fictional characters; no real people.{' '}
        {feed?.sample ? 'Prototype: sample market data.' : 'Market data: CoinGecko.'} No cookies, no tracking. <a href="/">Play Career Crash →</a>
      </footer>
    </main>
  );
}
