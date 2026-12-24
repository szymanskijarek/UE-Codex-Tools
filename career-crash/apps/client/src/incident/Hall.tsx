import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { FeedDesk, LiveCommentator, type Importance } from '@cc/commentary';
import { bundle } from '@cc/content';
import { addInfluence, emptyInfluence, floorClock, sessionInput, tallySession, type FloorClock, type Influence, type ScoredCountry } from '@cc/game-rules';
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
import { countryName, DEF, flagUrl, guessHome, info, KEYS, search } from './countries';
import { castLike, crowdStream, fallbackTally, flush, frozenTally, loadHour, myLikes, onLikes, othersPending, VOTE_URL, voteToken, type LikeEvent } from './likes';
import { tallyPastSessions } from './past';

const FEED_MAX = 30;
/** Behind the wall clock by more than this (ticks): play a little faster to catch up; far more, jump. */
const DRIFT_SOFT = 10;
const DRIFT_HARD = 120;
/** How long a SURGE placard stays up at the start of a session (ms). */
const SURGE_MS = 7000;
/** How long a session waits for its tally from the vote service before running on the last one it has (ms). */
const TALLY_WAIT_MS = 6000;
/** How often the likes still arriving are fetched (ms; the service caches them for 5 s). */
const POLL_MS = 10_000;

/** Viewer's clock; `?t=2026-10-06T14:37:00Z` pins the floor to another moment (screenshots, Rewind). */
const CLOCK_OFFSET = (() => {
  const t = new URLSearchParams(window.location.search).get('t');
  const at = t ? Date.parse(t) : NaN;
  return Number.isFinite(at) ? at - Date.now() : 0;
})();
const now = () => Date.now() + CLOCK_OFFSET;

/** `?c=pl` follows a country (09 §8.1); else the last one you followed, else a guess from your browser language. */
function firstFollow(): string {
  const q = new URLSearchParams(window.location.search).get('c')?.toUpperCase();
  if (q && DEF.cast[q]) return q;
  try {
    const saved = localStorage.getItem('incident:follow');
    if (saved && DEF.cast[saved]) return saved;
  } catch {
    // no storage
  }
  return guessHome() ?? 'ENG';
}

interface Past {
  hour: string;
  rows: Map<number, Influence[]>;
  best: Map<number, Moment | null>;
}
const NO_PAST: Past = { hour: '', rows: new Map(), best: new Map() };

interface FeedLine {
  key: number;
  text: string;
  kind: string;
}

/** The feed desk's clock: the viewer's, in ticks. */
const deskNow = () => Math.floor((now() * TICKS_PER_SECOND) / 1000);

function Flag({ k, size = 20 }: { k: string; size?: number }) {
  return <img class="di-flag" src={flagUrl(k)} alt="" width={Math.round((size * 4) / 3)} height={size} loading="lazy" />;
}

const fmt = (n: number) => (n >= 10000 ? `${(n / 1000).toFixed(0)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

export function Hall() {
  const watch = useWatch({ title: 'Diplomatic Incident', theme: 'corner-incident', stageClass: 'stage cb-stage' });
  const cornerRef = useRef(watch.corner);
  cornerRef.current = watch.corner;
  /** Stings in front of you, the three cues in the background (13 §6). */
  const sound = useMemo(() => new ShowSound(), []);
  const [clock, setClock] = useState<FloorClock>(() => floorClock(DEF, now()));
  const [lines, setLines] = useState<FeedLine[]>([]);
  /** The hour's finished sessions: influence, and the moment worth seeing again. */
  const [past, setPast] = useState<Past>(NO_PAST);
  const [muted, setMuted] = useState(true);
  const [follow, setFollowState] = useState<string>(firstFollow);
  const [camera, setCamera] = useState(false);
  const [query, setQuery] = useState('');
  const [toast, setToast] = useState('');
  const [likesV, setLikesV] = useState(0);
  const [surges, setSurges] = useState<{ keys: string[]; until: number }>({ keys: [], until: 0 });
  /** Bumped when the vote service answers. */
  const [votesV, setVotesV] = useState(0);
  /** The session (`hour#n`) running on a fallback tally because the service didn't answer in time. */
  const [delayed, setDelayed] = useState('');
  const sessionRef = useRef<{ key: string; input: ReturnType<typeof sessionInput>['input']; lineup: ReturnType<typeof sessionInput>['lineup']; scored: ScoredCountry[]; tally: Record<string, number>; surges: string[]; delayed: boolean } | null>(null);
  const [, setFrame] = useState(0);
  const playerRef = useRef<ReplayPlayer | null>(null);
  const rendererRef = useRef<BattleRenderer | null>(null);
  const keyRef = useRef(0);
  const cameraRef = useRef<string | null>(null);
  cameraRef.current = camera ? follow : null;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const closingRef = useRef<() => Influence[]>(() => []);
  /** Likes that have come in this session so far, by country (the crowd's as they land, and yours). */
  const arrivedRef = useRef<Map<string, number>>(new Map());
  /** Lobby rows lit up by a like, until when (ms). */
  const glowRef = useRef<Map<string, number>>(new Map());
  /** A like for a country this frame: a beam if they're on the floor, a glow in the lobby (09: support you can see). */
  const supportRef = useRef<(key: string, n: number, mine: boolean) => void>(() => {});
  /** Other viewers' likes this session already shown, by country (vote service). */
  const othersSeenRef = useRef<Record<string, number>>({});

  const followRef = useRef(follow);
  followRef.current = follow;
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
  const setFollow = (k: string) => {
    setFollowState(k);
    setQuery('');
    try {
      localStorage.setItem('incident:follow', k);
    } catch {
      // no storage
    }
  };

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

  // The vote service: earn a token and send any likes still waiting, in the background.
  useEffect(() => {
    if (!VOTE_URL) return;
    const id = setTimeout(() => void voteToken().then(() => flush()), 1500);
    return () => clearTimeout(id);
  }, []);

  // This session's tally from the vote service (09 §5.3), then the likes still arriving, every few seconds.
  useEffect(() => {
    if (!VOTE_URL) return;
    let alive = true;
    const key = `${clock.hour}#${clock.candle}`;
    const late = watch.heart.after(TALLY_WAIT_MS, () => alive && !frozenTally(clock.hour, clock.candle) && setDelayed(key));
    void loadHour(clock.hour, clock.candle).then(() => alive && setVotesV((v) => v + 1));
    const poll = watch.heart.every(POLL_MS, () => void loadHour(clock.hour, clock.candle, 1).then(() => alive && setVotesV((v) => v + 1)));
    return () => {
      alive = false;
      late();
      poll();
    };
  }, [clock.hour, clock.candle]);

  // The session's input: likes frozen at its start (09 §5.3). Until the service has answered, the last session stays up.
  const sessionKey = `${clock.hour}#${clock.candle}`;
  const frozen = frozenTally(clock.hour, clock.candle);
  const ready = !!frozen || delayed === sessionKey;
  const session = useMemo(() => {
    if (!ready) return sessionRef.current;
    const tally = frozen ?? fallbackTally(clock.hour, clock.candle);
    const prev = clock.candle > 0 ? (frozenTally(clock.hour, clock.candle - 1) ?? fallbackTally(clock.hour, clock.candle - 1)) : undefined;
    const { input, lineup, scored, surges } = sessionInput(bundle, DEF, clock.hour, clock.candle, tally, prev);
    return (sessionRef.current = { key: sessionKey, input, lineup, scored, tally, surges, delayed: !frozen && !!VOTE_URL });
    // `frozen` is looked up again on every answer from the service (votesV), but a session that has started keeps its tally.
  }, [sessionKey, ready]);
  const counting = session?.key === sessionKey && session.delayed;
  void votesV;

  // Likes from anywhere on the site (this page, the career feed, another tab), as they're cast.
  useEffect(
    () =>
      onLikes((e: LikeEvent) => {
        if (e.hour !== floorClock(DEF, now()).hour) return;
        setLikesV((v) => v + 1);
        supportRef.current(e.key, e.n, e.mine);
        if (e.source === 'careercrash') say('incident_liked_away', { country: countryName(e.key) }, 'liked');
        else if (e.mine) say('incident_liked', { country: countryName(e.key) }, 'liked');
      }),
    [],
  );

  // Earlier sessions of this hour, worked out in the background: only those that didn't play out on this page.
  const pastRef = useRef(past);
  pastRef.current = past;
  const file = (hour: string, s: number, rows: Influence[], best: Moment | null) =>
    setPast((p) => {
      const old = p.hour === hour ? p : NO_PAST;
      return { hour, rows: new Map(old.rows).set(s, rows), best: new Map(old.best).set(s, best) };
    });
  useEffect(() => {
    if (!ready) return;
    const known = pastRef.current.hour === clock.hour ? pastRef.current.rows : NO_PAST.rows;
    const todo = Array.from({ length: clock.candle }, (_, s) => s).filter((s) => !known.has(s));
    if (todo.length) return tallyPastSessions(clock.hour, todo, (s, rows, best) => file(clock.hour, s, rows, best));
  }, [clock.hour, clock.candle, ready]);

  // "While you were working" (13 §6): told once the hour's earlier sessions are counted.
  const [backFrom, setBackFrom] = useState<{ since: number; ms: number } | null>(null);
  const [recap, setRecap] = useState<RecapInfo | null>(null);
  const recapRef = useRef<(from: { since: number; ms: number }) => RecapInfo | null>(() => null);
  useAway(!!watch.corner, (leftAt, ms) => setBackFrom({ since: leftAt + CLOCK_OFFSET, ms }));
  useEffect(() => {
    const info = backFrom && recapRef.current(backFrom);
    if (!info) return;
    setBackFrom(null);
    setRecap(info);
  });
  watch.heart.audible = () => !mutedRef.current;
  sound.muted = muted;

  // Other viewers' likes as the service reports them: spread over the next poll as beams (09 §5.4).
  useEffect(() => {
    if (!VOTE_URL || !session) return;
    const now = othersPending(clock.hour, clock.candle);
    const seen = othersSeenRef.current;
    const timers: (() => void)[] = [];
    for (const [k, n] of Object.entries(now)) {
      const fresh = n - (seen[k] ?? 0);
      if (fresh <= 0) continue;
      seen[k] = n;
      const bunches = Math.min(4, fresh);
      for (let i = 0; i < bunches; i++) {
        const share = Math.floor(fresh / bunches) + (i < fresh % bunches ? 1 : 0);
        timers.push(watch.heart.after(Math.random() * (POLL_MS - 1000), () => supportRef.current(k, share, false)));
      }
    }
    return () => timers.forEach((stop) => stop());
  }, [votesV, session]);

  // The current session: catch up to the wall clock, then play along with it.
  useEffect(() => {
    if (!watch.stage.isConnected || !session) return;
    const { input, lineup, surges: jumped } = session;
    const t0 = performance.now();
    const player = new ReplayPlayer(input, { probe: false });
    const startAt = Math.min(floorClock(DEF, now()).tick, input.endless!.ticks);
    player.seek(startAt);
    player.drainEvents();
    console.info(`[incident] session ${clock.candle + 1}: caught up ${startAt} ticks in ${(performance.now() - t0).toFixed(0)} ms`);
    playerRef.current = player;
    const commentator = new LiveCommentator(bundle, input, desk, deskNow() - startAt);
    commentator.consume(player.world.events, player.world.events, true);
    const renderer = new BattleRenderer(input);
    rendererRef.current = renderer;
    renderer.sfx.setMuted(mutedRef.current);
    const keyOf = (entityId: number) => input.teams[player.world.byId.get(entityId)?.team ?? -1]?.playerId ?? '';
    const vars = (k: string) => ({ country: countryName(k), name: info(k).name, flag: '' });
    // Support (09): every like shows. Other viewers' land as the service reports them (the prototype's sample crowd in seeded bunches); yours (from any page) at once.
    const crowd = VOTE_URL ? [] : crowdStream(clock.hour, clock.candle, input.endless!.ticks);
    let crowdAt = 0;
    const arrived = new Map<string, number>();
    for (; crowdAt < crowd.length && crowd[crowdAt]!.tick <= startAt; crowdAt++) arrived.set(crowd[crowdAt]!.key, (arrived.get(crowd[crowdAt]!.key) ?? 0) + crowd[crowdAt]!.n);
    if (VOTE_URL) for (const [k, n] of Object.entries(othersPending(clock.hour, clock.candle))) arrived.set(k, n);
    othersSeenRef.current = VOTE_URL ? othersPending(clock.hour, clock.candle) : {};
    for (const l of myLikes(clock.hour)) if (l.session === clock.candle) arrived.set(l.key, (arrived.get(l.key) ?? 0) + 1);
    arrivedRef.current = arrived;
    const lastBeam = new Map<string, number>();
    supportRef.current = (key, n, mine) => {
      arrived.set(key, (arrived.get(key) ?? 0) + n);
      const t = performance.now();
      // The crowd's beams no more than one per country every 1.5 s, so a popular country glows rather than strobes.
      if (!mine && t - (lastBeam.get(key) ?? 0) < 1500) return;
      lastBeam.set(key, t);
      const team = input.teams.findIndex((x) => x.playerId === key);
      const ent = player.world.entities.find((x) => !x.removed && x.kind === 'char' && x.summonOf < 0 && x.team === team);
      if (ent) renderer.supportBeam(ent.id, info(key).color, mine);
      else glowRef.current.set(key, Date.now() + (mine ? 1600 : 900));
    };
    // Surges at the seam (09 §5.4): scores that jumped since the last session.
    if (jumped.length && startAt < 140) {
      setSurges({ keys: jumped, until: Date.now() + SURGE_MS });
      for (const k of jumped.slice(0, 2)) say('incident_surge', vars(k), 'surge');
    }
    sound.background = !!cornerRef.current || document.hidden;
    if (startAt < 40) {
      const first = lineup.order[0]!;
      if (clock.candle === 0) say('incident_opening', { first: countryName(first), hour: `${clock.hour.slice(11, 13)}:00` }, 'open');
      else say('incident_open', { v: clock.candle + 1, first: countryName(first) }, 'open');
      if (lineup.derby) say('incident_derby', { a: countryName(lineup.derby.a), b: countryName(lineup.derby.b) }, 'derby');
      if (clock.candle === 0) sound.play('start', 'big');
    }
    renderer.drivenBy(watch.stage);
    let stopBeat = () => {};
    let last = performance.now();
    let alive = true;
    let recessSaid = player.done;
    let lastUi = 0;
    let followed: string | null = null;
    const badges = new Map(input.teams.map((t) => [t.playerId, flagUrl(t.playerId)]));
    void renderer
      .setBadges(badges)
      .then(() => renderer.mount(watch.stage))
      .then(() => {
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
          const flow = renderer.timeScale();
          player.advance(dt * flow);
          const events: BattleEvent[] = player.drainEvents();
          renderer.render(player, flow ? dt : dt * 0.1, events);
          if (shown) renderer.paint();
          for (; crowdAt < crowd.length && crowd[crowdAt]!.tick <= player.tick; crowdAt++) supportRef.current(crowd[crowdAt]!.key, crowd[crowdAt]!.n, false);
          if (events.length) {
            for (const l of commentator.consume(events, player.world.events)) push(l.text, l.kind, l.importance);
            for (const e of events) {
              // An institution bursts in (09 §7.2).
              if (e.type === 'crash') sound.play('crash', 'big');
              if (e.type !== 'walkon') continue;
              const inK = input.teams[e.v]?.playerId ?? '';
              const outK = keyOf(e.b);
              // Your own country's comings and goings always make the feed.
              say('incident_walkon', vars(inK), 'walkon', inK === followRef.current);
              if (outK) say('incident_out', vars(outK), 'out', outK === followRef.current);
              if (inK === followRef.current) sound.play(null, 'yours');
              else if (outK === followRef.current) sound.play(null, 'down');
            }
          }
          if (player.done && !recessSaid) {
            recessSaid = true;
            const rows = tallySession(DEF, input.teams.map((x) => x.playerId), player.world.events, player.tick).sort((a, b) => b.points - a.points);
            // On file for the hour's table, unless it ran on stand-in votes: that one is counted again with the real ones.
            if (session.key === `${clock.hour}#${clock.candle}` && !session.delayed) {
              const { events: all, byId } = player.world;
              file(clock.hour, clock.candle, rows, bestMoment(all, (id) => byId.get(id)?.kind === 'char' && byId.get(id)!.summonOf < 0));
            }
            if (clock.candle === clock.candles - 1) {
              const hourRows = closingRef.current();
              say('incident_closing', { country: countryName(hourRows[0]?.key ?? ''), last: countryName(hourRows[hourRows.length - 1]?.key ?? '') }, 'recess');
              sound.play('win', 'big');
            } else {
              say('incident_recess', { country: countryName(rows[0]?.key ?? '') }, 'recess');
              sound.play('crash', null);
            }
          }
          // Follow your country with the camera.
          const f = cameraRef.current;
          const ent = f ? player.world.entities.find((x) => !x.removed && x.kind === 'char' && x.summonOf < 0 && input.teams[x.team]?.playerId === f) : undefined;
          const want = ent ? `${f}:${ent.id}` : null;
          if (want !== followed) {
            followed = want;
            renderer.setReplay(ent ? [ent.id] : null, ent ? `👀 ${countryName(f!)}` : '', ent?.name ?? '', 1);
          }
          if (!mutedRef.current && !player.done) music.play('office');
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
  }, [session]);

  if (!session)
    return (
      <main class="cb-page di-page">
        <p class="di-counting">🗳️ Counting the votes…</p>
      </main>
    );
  const { input, lineup, scored } = session;
  const player = playerRef.current;
  const teamKeys = input.teams.map((t) => t.playerId);
  const live = player ? tallySession(DEF, teamKeys, player.world.events, player.tick) : emptyInfluence(teamKeys);
  const pastRows = past.hour === clock.hour ? past.rows : NO_PAST.rows;
  let hour = emptyInfluence(KEYS);
  for (let c = 0; c < clock.candle; c++) {
    const rows = pastRows.get(c);
    if (rows) hour = addInfluence(DEF, hour, rows);
  }
  const countingPast = Array.from({ length: clock.candle }, (_, c) => c).some((c) => !pastRows.has(c));
  const table = hour.map((h) => {
    const l = live.find((r) => r.key === h.key);
    return l ? { ...h, points: h.points + l.points, kos: h.kos + l.kos, floorS: h.floorS + l.floorS } : h;
  });
  table.sort((a, b) => b.points - a.points || (a.key < b.key ? -1 : 1));
  closingRef.current = () => table;
  const scoreOf = new Map<string, ScoredCountry>(scored.map((c) => [c.key, c]));

  // Who's on the floor and who's waiting (09 §4).
  const onFloor = player
    ? player.world.entities.filter((e) => !e.removed && e.kind === 'char' && e.summonOf < 0 && e.team >= 0 && e.team < teamKeys.length).map((e) => ({ key: teamKeys[e.team]!, hpBp: e.maxHp ? Math.round((e.hp * 100) / e.maxHp) : 100, out: e.state === 'ko' }))
    : lineup.order.slice(0, DEF.candle.seats ?? 10).map((key) => ({ key, hpBp: 100, out: false }));
  const lobby = player ? player.world.lobby.map((t) => teamKeys[t]!) : lineup.order.slice(DEF.candle.seats ?? 10);
  const elapsedS = (player?.tick ?? 0) / TICKS_PER_SECOND;
  const walkOns = player ? player.world.events.filter((e) => e.type === 'walkon').length : 0;
  const perWalkOn = walkOns >= 3 ? elapsedS / walkOns : 11.5;
  const eta = (i: number) => Math.max(1, Math.round((i + 1) * perWalkOn));
  const etaText = (i: number) => (eta(i) < 90 ? `~${eta(i)}s` : `~${Math.round(eta(i) / 60)} min`);

  const followOnFloor = onFloor.find((f) => f.key === follow);
  const followLobby = lobby.indexOf(follow);
  const liked = myLikes(clock.hour).some((l) => l.key === follow);
  void likesV;
  const tallyNow = session.tally[follow] ?? 0;
  // Counts up as the session's likes land, rather than all at once.
  const pending = arrivedRef.current.get(follow) ?? 0;
  const seamAt = `${clock.hour.slice(11, 13)}:${String(((clock.candle + 1) * 5) % 60).padStart(2, '0')}`;
  const secsLeft = clock.breaker || clock.closing ? 0 : Math.max(0, Math.ceil((clock.fightTicks - clock.tick) / TICKS_PER_SECOND));
  const rewinding = CLOCK_OFFSET !== 0;
  const hourLabel = `${clock.hour.slice(11, 13)}:00–${String((Number(clock.hour.slice(11, 13)) + 1) % 24).padStart(2, '0')}:00\u00a0UTC`;
  const winnerOf = (c: number) => {
    const rows = pastRows.get(c);
    return rows ? ([...rows].sort((a, b) => b.points - a.points)[0]?.key ?? null) : null;
  };
  const myRank = table.findIndex((r) => r.key === follow) + 1;
  recapRef.current = ({ since, ms }) => {
    if (countingPast || clock.candle === 0) return null;
    // The sessions missed, as far as this hour goes.
    const start = Date.parse(`${clock.hour}:00:00Z`);
    const missed = [...pastRows.keys()].filter((c) => c < clock.candle && start + (c + 1) * (3_600_000 / clock.candles) > since);
    const mine = table[myRank - 1];
    const lines = [liveLine('away_incident_leader', { country: countryName(table[0]!.key), pts: table[0]!.points, last: countryName(table[table.length - 1]!.key) })];
    if (mine && myRank > 1) lines.push(liveLine('away_incident_follow', { country: countryName(follow), rank: myRank, pts: mine.points }));
    const wins = new Map<string, number>();
    for (const c of missed) wins.set(winnerOf(c) ?? '', (wins.get(winnerOf(c) ?? '') ?? 0) + 1);
    const [best] = [...wins].sort((a, b) => b[1] - a[1]);
    if (best && best[1] > 1) lines.push(liveLine('away_incident_sessions', { country: countryName(best[0]), n: best[1], m: missed.length }));
    const bruiser = [...table].sort((a, b) => b.kos - a.kos)[0]!;
    if (bruiser.kos > 1) lines.push(liveLine('away_incident_kos', { country: countryName(bruiser.key), n: bruiser.kos }));
    const pick = missed.filter((c) => past.best.get(c)).sort((a, b) => past.best.get(b)!.kos - past.best.get(a)!.kos)[0];
    const tallyOf = (c: number) => frozenTally(clock.hour, c) ?? fallbackTally(clock.hour, c);
    const fight = pick === undefined ? null : sessionInput(bundle, DEF, clock.hour, pick, tallyOf(pick), pick > 0 ? tallyOf(pick - 1) : undefined).input;
    return {
      ms,
      lines: lines.slice(0, 3),
      ...(fight ? { replay: { input: fight, moment: past.best.get(pick!)!, badges: new Map(fight.teams.map((t) => [t.playerId, flagUrl(t.playerId)])) } } : {}),
    };
  };
  const secs = `${Math.floor(secsLeft / 60)}:${String(secsLeft % 60).padStart(2, '0')}`;
  const found = search(query);

  const doLike = () => {
    if (castLike(follow, 'hall', now())) {
      setToast(`👍 +1 for ${countryName(follow)} · counts from ${seamAt}`);
      setTimeout(() => setToast(''), 2600);
    }
  };
  const share = async () => {
    const name = countryName(follow);
    const url = `${window.location.origin}/incident/?c=${follow.toLowerCase()}`;
    const kos = live.find((r) => r.key === follow)?.kos ?? 0;
    const text = followOnFloor
      ? `${name} is on the floor RIGHT NOW${kos ? ` with ${kos} KO${kos > 1 ? 's' : ''}` : ''}. Like to keep them standing 👉`
      : followLobby >= 0
        ? `${name} is on in ~${eta(followLobby) < 60 ? `${eta(followLobby)} seconds` : `${Math.round(eta(followLobby) / 60)} minutes`} and needs backup 👉`
        : `${name} needs you at the Diplomatic Incident 👉`;
    try {
      if (navigator.share) await navigator.share({ title: 'Diplomatic Incident', text, url });
      else {
        await navigator.clipboard.writeText(`${text} ${url}`);
        setToast('📋 Link copied');
        setTimeout(() => setToast(''), 2000);
      }
    } catch {
      // cancelled
    }
  };
  const toggleSound = () => {
    const m = !muted;
    setMuted(m);
    rendererRef.current?.sfx.setMuted(m);
    music.unlock();
    if (m) music.finish(400);
  };

  return (
    <main class="cb-page di-page">
      <header class="cb-head">
        <a class="cb-brand" href="/" title="Career Crash">
          <span class="di-logo" aria-hidden="true">
            🔨
          </span>
          <span>
            <b>Diplomatic Incident</b>
            <small>by Career Crash</small>
          </span>
        </a>
        <div class="cb-clock">
          <b>{hourLabel}</b>
          <small>
            {rewinding && <span class="cb-rewind-tag">⏪ Rewind · </span>}
            Session {clock.candle + 1}/{clock.candles} · {clock.closing ? 'closing ceremony' : clock.breaker ? 'recess' : `${secs} left`}
            {lineup.derby && <span class="di-derby-tag"> · ⚔️ derby hour</span>}
          </small>
        </div>
        <CornerButton watch={watch} />
        <button class="ghost small" onClick={toggleSound} aria-label={muted ? 'Sound on' : 'Sound off'}>
          {muted ? '🔇' : '🔊'}
        </button>
      </header>
      <CornerView
        watch={watch}
        tag={clock.closing || clock.opening ? 'Ceremony' : clock.breaker ? 'Recess' : clock.candle === clock.candles - 1 ? 'Last session' : 'Live'}
        head={`Session ${clock.candle + 1}/${clock.candles} · ${clock.closing ? 'closing ceremony' : clock.breaker ? 'recess' : secs}`}
        line={table.slice(0, 3).map((r, i) => (
          <>
            {i > 0 && ' · '}
            <Flag k={r.key} size={11} /> <b>{countryName(r.key)}</b> {r.points}
          </>
        ))}
        muted={muted}
        onSound={toggleSound}
      >
        <p>
          <b>
            <Flag k={follow} size={13} /> {countryName(follow)}
            {myRank > 0 && ` · #${myRank}`}
          </b>
          <small>{followOnFloor ? (followOnFloor.out ? 'Being escorted out' : 'On the floor now') : followLobby >= 0 ? `In the lobby, on in ${etaText(followLobby)}` : 'Waiting'}</small>
        </p>
        <button class="go" onClick={doLike} disabled={liked}>
          {liked ? '✅ Liked this hour' : `👍 Like, counts from ${seamAt}`}
        </button>
      </CornerView>
      {recap && <Recap info={recap} onClose={() => setRecap(null)} />}

      <section class="di-likebar" style={{ '--c': info(follow).color }}>
        <div class="di-you">
          <Flag k={follow} size={36} />
          <div>
            <b>{countryName(follow)}</b>
            <small>
              {info(follow).name} ·{' '}
              {followOnFloor ? (followOnFloor.out ? 'down! being escorted out' : 'on the floor now') : followLobby >= 0 ? `in the lobby, #${followLobby + 1} · on in ${etaText(followLobby)}` : 'waiting'}
              {myRank > 0 && ` · #${myRank} this hour`}
            </small>
          </div>
        </div>
        <div class="di-count">
          <b>{fmt(tallyNow)}</b>
          <small>likes this hour</small>
          {pending > 0 && <small class="di-pending">+{fmt(pending)} arriving at {seamAt}</small>}
        </div>
        <div class="di-actions">
          <button class={`di-like${liked ? ' done' : ''}`} onClick={doLike} disabled={liked} aria-label={liked ? 'Liked this hour' : `Like ${countryName(follow)}`}>
            {liked ? '✅ Liked' : '👍 Like'}
          </button>
          <button class="ghost small" onClick={() => void share()} aria-label="Share">
            📣 Send help
          </button>
          <button class={`ghost small${camera ? ' on' : ''}`} onClick={() => setCamera(!camera)} aria-label="Follow with the camera">
            🎥
          </button>
        </div>
        <div class="di-search">
          <input type="search" placeholder="Find a country…" value={query} onInput={(e) => setQuery((e.target as HTMLInputElement).value)} aria-label="Find a country" />
          {found.length > 0 && (
            <ul class="di-found">
              {found.map((k) => (
                <li>
                  <button onClick={() => setFollow(k)}>
                    <Flag k={k} size={16} /> {countryName(k)}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <div class="cb-ticker di-chamber" role="list" aria-label="On the floor">
        {onFloor.map((f) => {
          const s = scoreOf.get(f.key);
          return (
            <button role="listitem" class={`cb-coin di-seat${follow === f.key ? ' on' : ''}${f.out ? ' out' : ''}`} style={{ '--c': info(f.key).color }} onClick={() => setFollow(f.key)} title={`${countryName(f.key)} · ${info(f.key).name}`}>
              <span class="cb-coin-top">
                <Flag k={f.key} size={18} />
                <b>{f.key}</b>
                {s?.mandate && <span class="cb-badge">📜</span>}
                {lineup.derby && (lineup.derby.a === f.key || lineup.derby.b === f.key) && <span class="cb-badge">⚔️</span>}
                {surges.until > Date.now() && surges.keys.includes(f.key) && <span class="cb-badge">📈</span>}
              </span>
              <span class="cb-hp">
                <i style={{ width: `${f.out ? 0 : f.hpBp}%` }} />
              </span>
              <small class="cb-name">{f.out ? 'escorted out' : countryName(f.key)}</small>
            </button>
          );
        })}
      </div>

      <div class="cb-body">
        <div class="cb-stage-wrap">
          <StageSlot watch={watch} />
          {clock.opening && (
            <div class="cb-overlay opening di-ceremony">
              <b>🔨 OPENING CEREMONY</b>
              <div class="cb-placards">
                {lineup.order.slice(0, DEF.candle.seats ?? 10).map((k) => (
                  <span class="cb-placard up" style={{ '--c': info(k).color }}>
                    <Flag k={k} size={14} /> <b>{countryName(k)}</b>
                    {k === lineup.host ? ' 🏠' : ''}
                  </span>
                ))}
              </div>
              <small>
                Host this hour: {countryName(lineup.host)} (it's 8 in the evening there) · likes reset · one like per country per hour
              </small>
            </div>
          )}
          {counting && (
            <div class="di-surge di-delayed" role="status">
              🗳️ Counting delayed: this session runs on the last likes we had
            </div>
          )}
          {surges.until > Date.now() && !clock.opening && (
            <div class="di-surge" role="status">
              📈 SURGE: {surges.keys.slice(0, 3).map((k) => countryName(k)).join(', ')}
            </div>
          )}
          {lineup.derby && player && player.tick < 200 && !clock.opening && (
            <div class="di-surge di-derby" role="status">
              ⚔️ DERBY: <Flag k={lineup.derby.a} size={14} /> {countryName(lineup.derby.a)} vs <Flag k={lineup.derby.b} size={14} /> {countryName(lineup.derby.b)}
            </div>
          )}
          {clock.breaker && (
            <div class="cb-overlay breaker di-recess">
              <b>🔨 RECESS</b>
              <small>
                Likes counted · next session in {Math.ceil(clock.msToNext / 1000)}s
              </small>
            </div>
          )}
          {clock.closing && (
            <div class="cb-overlay closing di-ceremony">
              <b>🏛️ CLOSING CEREMONY</b>
              <ol class="cb-podium">
                {table.slice(0, 3).map((r, i) => (
                  <li style={{ '--c': info(r.key).color }}>
                    <span>{['🥇', '🥈', '🥉'][i]}</span> <Flag k={r.key} size={16} /> <b>{countryName(r.key)}</b> · {r.points} influence
                  </li>
                ))}
              </ol>
              {table.length > 0 && (
                <small>
                  📜 {countryName(table[0]!.key)} passes the hour's resolution · 📝 {countryName(table[table.length - 1]!.key)} carries the minutes
                </small>
              )}
              <small>Next session in {Math.ceil(clock.msToNext / 1000)}s</small>
            </div>
          )}
        </div>

        <aside class="cb-side">
          <section class="cb-card di-lobby">
            <h2>
              Lobby <small class="muted">next to walk on</small>
            </h2>
            <ol class="di-queue">
              {lobby.slice(0, 12).map((k, i) => (
                <li class={`${k === follow ? 'on' : ''}${lineup.wildcards.includes(k) ? ' wild' : ''}${(glowRef.current.get(k) ?? 0) > Date.now() ? ' glow' : ''}`} style={{ '--c': info(k).color }}>
                  <button onClick={() => setFollow(k)} title={info(k).name}>
                    <Flag k={k} size={16} />
                    <span>{countryName(k)}</span>
                    {lineup.wildcards.includes(k) && <small class="di-wild">🃏</small>}
                    <small class="muted">{etaText(i)}</small>
                  </button>
                </li>
              ))}
            </ol>
          </section>
          <section class="cb-card">
            <h2>
              This hour <small class="muted">{countingPast ? 'counting earlier sessions…' : 'influence'}</small>
            </h2>
            <ol class="cb-table di-table">
              {table.slice(0, 15).map((r, i) => (
                <li style={{ '--c': info(r.key).color }} class={r.key === follow ? 'on' : ''}>
                  <span class="cb-rank">{i + 1}</span>
                  <b>
                    <Flag k={r.key} size={13} /> {countryName(r.key)}
                  </b>
                  <span class="cb-pts">{r.points}</span>
                  <small class="muted">
                    {r.kos} KO · 👍 {fmt(session.tally[r.key] ?? 0)}
                  </small>
                </li>
              ))}
            </ol>
            <div class="cb-candles" aria-label="Sessions this hour">
              {Array.from({ length: clock.candles }, (_, c) => {
                const w = winnerOf(c);
                return <span class={`cb-candle${c === clock.candle ? ' now' : ''}${c < clock.candle ? ' done' : ''}`} style={w ? { background: info(w).color } : undefined} title={w ? `Session ${c + 1}: ${countryName(w)}` : `Session ${c + 1}`} />;
              })}
            </div>
          </section>
          <section class="cb-card cb-feed">
            <h2>Communiqués</h2>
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

      {toast && <div class="di-toast">{toast}</div>}

      <footer class="cb-foot">
        <b>Not diplomacy. Not advice of any kind.</b> Fictional delegates; no real people, and no politics.{' '}
        {VOTE_URL ? (
          <>
            Likes are real: one per country per hour from each device. A like stores a random token in your browser and, on our server, a one-way hash of it
            next to the countries it liked, deleted two hours after the hour; totals per country are kept. No accounts, no location.
          </>
        ) : (
          <>Prototype: other viewers' likes are a sample; yours stay in this browser.</>
        )}{' '}
        No cookies, no tracking. Flags: flag-icons (MIT). <a href="/">Play Career Crash →</a>
      </footer>
    </main>
  );
}

