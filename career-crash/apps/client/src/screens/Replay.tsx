import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { arenaSong, matchTempo, music } from '../replay/music';
import { buildReport, LiveCommentator, type BattleReport, type LiveLine } from '@cc/commentary';
import { bundle } from '@cc/content';
import { stageInfo } from '@cc/game-rules';
import { simulate, type BattleEvent } from '@cc/sim';
import { recordGrudges } from '../sandbox-rivals';
import { api } from '../api';
import { nameOf } from '../i18n';
import { currentReplay, navigate, notify } from '../state';
import { ReplayPlayer } from '../replay/player';
import { BattleRenderer } from '../replay/renderer';
import { Card, CareerChain, Empty } from '../ui/components';
import { career, collectResults } from '../career/model';
import { developPhoto, queueNextFight, showPending, startNextFight } from '../career/CoreActions';
import { canKeepGoing, friendlyFight, logFight, losingStreak, run, setKeepGoing, waitingFor } from '../career/keep-going';
import { careerRecap } from '../career/recap';
import { keepAwake } from '../wake-lock';
import { beatMs } from '../watch/heart';
import { BACKGROUND_LEVEL, ShowSound } from '../watch/cues';
import { liveLine } from '../watch/lines';
import { bestMoment } from '../watch/moment';
import { Recap, type RecapInfo } from '../watch/Recap';
import { CornerButton, CornerView, StageSlot, useAway, useWatch } from '../watch/Watch';

const SPEEDS = [1, 2, 4];
const FEED_MAX = 40;
const MAX_REPLAYS = 5;
const REPLAY_SPEED = 0.35;
/** Action replays: how far before the moment they start, how they end (ticks; 20 per second). */
const REPLAY_PRE_TICKS = 16;
const REPLAY_POST_TICKS = 12;
/** Run-up plays near full speed; slow motion only around each impact. */
const REPLAY_RUNUP_SPEED = 0.9;
const REPLAY_SLOW_WINDOW = 7;
/** How long a boss's entrance holds the fight before the first tick. */
const BOSS_INTRO_MS = 3600;
/** Gatecrashers (07): how long the fight holds while they make their entrance, and the gap between their lines. */
const CRASH_INTRO_MS = 3400;
const CRASH_LINE_GAP_MS = 900;
/** Keep going (13 §8): how long the result stays up before the next fight. */
const NEXT_MS = 9000;
/**
 * Whether action replays are on. A new key (was `cc.replays`): the old toggle
 * was a bare ⟲ that looked like "watch again", so players switched replays off
 * by accident and never got them back. Everyone starts with them on again.
 */
const REPLAY_KEY = 'cc.replays.v2';

function readReplayPref(): boolean {
  try {
    return window.localStorage.getItem(REPLAY_KEY) !== '0';
  } catch {
    return true;
  }
}

/** Pending/active slow-motion action replay of a big moment (KO, explosion, machine run-over). */
interface ActionReplay {
  tick: number;
  /** Last moment merged into this replay (a machine mowing down several people is one replay). */
  endTick: number;
  /** Who/what caused it: a machine or thrower; used to merge and to cool down repeats. */
  source: number;
  focus: number[];
  startAt: number;
  returnTick: number;
  prevSpeed: number;
  active: boolean;
  /** Grudge settled: slower, with its own badge, even past the replay cap. */
  dramatic?: boolean;
  /** The viewer pressed Skip replay: end it on the next frame. */
  skip?: boolean;
}

/** The same words for as long as the same boss is waiting. */
const askLine = (stage: number, boss: string) => liveLine('boss_waiting', { boss }, (stage * 0.37) % 1);

interface FeedLine extends LiveLine {
  key: number;
}

export function Replay({ battleId }: { battleId?: string }) {
  const watch = useWatch({ title: 'Career Crash', theme: 'corner-career', stageClass: 'stage' });
  const cornerRef = useRef(watch.corner);
  cornerRef.current = watch.corner;
  /** Stings in front of you, the three cues in the background (13 §6). */
  const sound = useMemo(() => new ShowSound(), []);
  /** Seconds until the next fight starts by itself. */
  const [nextIn, setNextIn] = useState<number | null>(null);
  const [recap, setRecap] = useState<RecapInfo | null>(null);
  const playerRef = useRef<ReplayPlayer | null>(null);
  const rendererRef = useRef<BattleRenderer | null>(null);
  const commentatorRef = useRef<LiveCommentator | null>(null);
  const keyRef = useRef(0);
  /** The fight-over bar has been scrolled into view once for this ending. */
  const overShownRef = useRef(false);
  const [tick, setTick] = useState(0);
  const [speed, setSpeed] = useState(1);
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [replaysOn, setReplaysOn] = useState(readReplayPref);
  const replaysOnRef = useRef(replaysOn);
  const actionRef = useRef<ActionReplay | null>(null);
  /** Boss entrance before the first tick: the camera on the boss while they deliver a line. */
  const introRef = useRef<{ id: number; until: number; line: string; spoken: boolean } | null>(null);
  const startBossIntro = (player: ReplayPlayer, renderer: BattleRenderer) => {
    for (const snap of player.input.teams.flatMap((t) => t.characters)) {
      const job = snap.careers[snap.careers.length - 1] ?? '';
      if (!bundle.careers.find((c) => c.id === job)?.boss) continue;
      const ent = player.world.entities.find((e) => e.snapshotId === snap.id);
      if (!ent) continue;
      const lines = bundle.live[`boss_intro_${job.replace('career.', '')}`] ?? ['…'];
      const line = lines[Math.floor(Math.random() * lines.length)]!;
      introRef.current = { id: ent.id, until: performance.now() + BOSS_INTRO_MS, line, spoken: false };
      renderer.setReplay([ent.id], '☠ BOSS FIGHT', `${snap.name} · ${nameOf(job)}`, 0.85);
      sound.play('boss', 'big');
      const feed = (bundle.live.boss_intro_feed ?? ['{name}: “{line}”'])[0]!;
      pushLines([{ tick: 0, text: feed.replace('{name}', snap.name).replace('{job}', nameOf(job)).replace('{line}', line), kind: 'boss', importance: 3, actors: [ent.id] }]);
      return;
    }
  };
  /** Gatecrashers bursting in: the fight holds while the camera's on them and each shouts a catchphrase. */
  const lastKoStingRef = useRef(-1e9);
  const crashRef = useRef<{ ids: number[]; lines: string[]; spoken: boolean[]; start: number } | null>(null);
  const startCrash = (player: ReplayPlayer, renderer: BattleRenderer, setId: string, now: number) => {
    const set = bundle.crashers.find((c) => c.id === setId);
    if (!set) return;
    const side = player.input.teams.length;
    const ids = player.world.entities.filter((e) => e.kind === 'char' && e.team === side && e.summonOf < 0).map((e) => e.id);
    if (!ids.length) return;
    const pickLine = (l: string[], i: number) => l[(Math.floor(Math.random() * l.length) + i) % l.length]!;
    const lines = ids.map((_, i) => pickLine(i === 0 ? set.leader.lines : set.henchmen.lines, i));
    crashRef.current = { ids, lines, spoken: ids.map(() => false), start: now };
    sound.play('crash', 'big');
    renderer.setReplay(ids, '🚨 GATECRASHERS!', `${nameOf(set.id)} · ${set.leader.name}, ${nameOf(set.leader.persona)}`, 0.9);
  };
  const endBossIntro = (tick: number) => {
    sound.play('start', null);
    introRef.current = null;
    rendererRef.current?.setReplay(null);
    const go = bundle.live.boss_fight ?? ['Fight!'];
    pushLines([{ tick, text: go[Math.floor(Math.random() * go.length)]!, kind: 'boss', importance: 3, actors: [] }]);
  };
  const replayCountRef = useRef(0);
  /** Everything up to this tick has been shown in a replay; sources on cooldown until tick. */
  const coveredRef = useRef(-1);
  const grudgesRecordedRef = useRef(false);
  const sourceCooldownRef = useRef(new Map<number, number>());
  const [inReplay, setInReplay] = useState(false);
  const [feed, setFeed] = useState<FeedLine[]>([]);
  const [report, setReport] = useState<BattleReport | null>(null);
  const [loading, setLoading] = useState(false);
  const rep = currentReplay.value;

  // Keep the screen on while the fight plays, like a video; let it dim when paused, over or left.
  const playing = !paused && !!playerRef.current && tick < playerRef.current.totalTicks;
  useEffect(() => keepAwake(playing), [playing]);
  useEffect(() => () => keepAwake(false), []);

  // Deep link: load from the server when we don't already have the input.
  useEffect(() => {
    if (battleId === 'career') {
      // Reloaded in the middle of a career fight: it's in the save, so show it again.
      if (!rep) showPending(career.value);
      return;
    }
    if (!battleId || battleId === 'local' || rep?.id === battleId) return;
    setLoading(true);
    api
      .battle(battleId)
      .then(
        (r) =>
          (currentReplay.value = {
            id: r.id,
            input: r.input,
            resultHash: r.resultHash,
            title: `${r.summary.attackerName} vs ${r.summary.defenderName}`,
            back: '/reports',
          }),
      )
      .catch((e: Error) => notify(e.message, 'error'))
      .finally(() => setLoading(false));
  }, [battleId]);

  const pushLines = (lines: LiveLine[]) => {
    if (lines.length === 0) return;
    for (const l of lines) watch.captions.offer(l.text, l.importance, performance.now());
    setFeed((f) => [...lines.map((l) => ({ ...l, key: keyRef.current++ })).reverse(), ...f].slice(0, FEED_MAX));
  };

  /** Rebuild the commentator's knowledge up to the player's current tick without emitting lines. */
  const resetCommentary = (player: ReplayPlayer) => {
    const c = new LiveCommentator(bundle, player.input);
    c.consume(player.world.events, player.world.events, true);
    commentatorRef.current = c;
    return c;
  };

  useEffect(() => {
    if (!rep || !watch.stage.isConnected) return;
    const player = new ReplayPlayer(rep.input);
    player.speed = speedRef.current;
    playerRef.current = player;
    if (rep.resultHash && player.finalHash !== rep.resultHash) {
      // 01 §3.3: a mismatch is a determinism bug; show the replay anyway and report it.
      console.warn('Replay desync', {
        expected: rep.resultHash,
        got: player.finalHash,
      });
      notify('Replay desync detected — please report this bug.', 'error');
    }
    setReport(buildReport(bundle, rep.input, simulate(rep.input, bundle)));
    // One fight can follow another on this screen: what the last one left behind goes.
    replayCountRef.current = 0;
    actionRef.current = null;
    introRef.current = null;
    crashRef.current = null;
    coveredRef.current = -1;
    sourceCooldownRef.current.clear();
    lastKoStingRef.current = -1e9;
    setInReplay(false);
    setPaused(false);
    setTick(0);
    setNextIn(null);
    watch.captions.clear();
    const commentator = resetCommentary(player);
    const stations = bundle.arenas.find((a) => a.id === rep.input.arenaId)?.stations ?? [];
    // Which fight location an entity is at (for "Meanwhile, at the Frozen Aisle:" lines).
    const locate = (id: number): number | null => {
      const e = player.world.byId.get(id);
      if (!e || e.kind !== 'char') return null;
      let best: number | null = null;
      let bestD = 6500;
      stations.forEach((s, i) => {
        const d = Math.hypot(e.x - s.at[0], e.y - s.at[1]);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      });
      return best;
    };
    const intro = commentator.intro();
    setFeed([{ ...intro, ...(rep.id === 'friendly' ? { text: liveLine('friendly_open') } : {}), key: keyRef.current++ }]);
    music.play(arenaSong(rep.input.arenaId));
    const renderer = new BattleRenderer(rep.input);
    rendererRef.current = renderer;
    setMuted(renderer.sfx.muted);
    renderer.drivenBy(watch.stage);
    let stopBeat = () => {};
    let last = performance.now();
    let alive = true;
    /** When the fight ended, for the pause before the next one. */
    let doneAt: number | null = null;
    const isFighter = (id: number) => {
      const e = player.world.byId.get(id);
      return e?.kind === 'char' && e.summonOf < 0;
    };
    /** Someone whose fall is news: the player's own character, or a boss. */
    const isBig = (id: number) => {
      const snap = player.world.byId.get(id)?.snapshotId;
      const who = snap && rep.input.teams.flatMap((t) => t.characters).find((c) => c.id === snap);
      return !!who && (who.id === career.value?.mainId || !!bundle.careers.find((c) => c.id === who.careers[who.careers.length - 1])?.boss);
    };
    void renderer.mount(watch.stage).then(() => {
      if (!alive) return;
      sound.background = !!cornerRef.current || document.hidden;
      startBossIntro(player, renderer);
      // Count-in for the fight (a boss fight gets it after the boss's entrance).
      if (!introRef.current) sound.play('start', null);
      const loop = (now: number, shown: boolean) => {
        const dt = beatMs(now, last, shown);
        last = now;
        sound.background = !!cornerRef.current || !shown;
        sound.muted = renderer.sfx.muted && !music.enabled;
        renderer.sfx.setLevel(sound.background ? BACKGROUND_LEVEL : 1);
        renderer.calm = !!cornerRef.current;
        const intro = introRef.current;
        if (intro) {
          if (!intro.spoken) intro.spoken = renderer.speak(intro.id, intro.line, BOSS_INTRO_MS - 500);
          if (now >= intro.until) endBossIntro(player.tick);
        }
        const crash = crashRef.current;
        if (crash) {
          // One catchphrase after another, then back to the fight.
          crash.ids.forEach((id, i) => {
            // Each line holds until the next one starts; the last holds to the end of the entrance.
            const last = i === crash.ids.length - 1;
            if (!crash.spoken[i] && now - crash.start >= i * CRASH_LINE_GAP_MS) crash.spoken[i] = renderer.speak(id, crash.lines[i]!, last ? CRASH_INTRO_MS - i * CRASH_LINE_GAP_MS : CRASH_LINE_GAP_MS + 150);
          });
          if (now - crash.start >= CRASH_INTRO_MS) {
            crashRef.current = null;
            renderer.setReplay(null);
          }
        }
        const ar = actionRef.current;
        // Start a pending action replay once the moment has had a beat to land (not over an entrance).
        if (ar && !ar.active && now >= ar.startAt && !crashRef.current) {
          ar.active = true;
          ar.returnTick = player.tick;
          ar.prevSpeed = player.speed;
          player.seek(Math.max(0, ar.tick - REPLAY_PRE_TICKS));
          coveredRef.current = Math.max(coveredRef.current, ar.endTick + 30);
          if (ar.source >= 0) sourceCooldownRef.current.set(ar.source, ar.endTick + 300);
          player.drainEvents();
          renderer.resetFx();
          renderer.setReplay(ar.focus, ar.dramatic ? '● GRUDGE SETTLED' : undefined);
          player.speed = REPLAY_RUNUP_SPEED;
          player.paused = false;
          setInReplay(true);
          const intro = bundle.live['replay_intro'] ?? ['Instant replay!'];
          pushLines([
            {
              tick: ar.tick,
              text: `⟲ ${intro[replayCountRef.current % intro.length]}`,
              kind: 'replay',
              importance: 3,
              actors: [],
            },
          ]);
        }
        // Hit stop: big impacts freeze the battle for a beat.
        const hold = !!introRef.current || !!crashRef.current;
        const flow = hold ? 0 : renderer.timeScale();
        player.advance(dt * flow);
        const events = player.drainEvents();
        renderer.render(player, flow || hold ? dt : dt * 0.1, events);
        if (shown) renderer.paint();
        if (ar?.active) {
          // Punchy: quick run-up, slow motion only around the impacts, then straight back.
          const slow = ar.dramatic ? REPLAY_SPEED * 0.7 : REPLAY_SPEED;
          const nearHit = [ar.tick, ar.endTick].some((h) => player.tick >= h - REPLAY_SLOW_WINDOW && player.tick <= h + REPLAY_SLOW_WINDOW);
          player.speed = nearHit ? slow : REPLAY_RUNUP_SPEED;
          if (ar.skip || player.tick >= ar.endTick + REPLAY_POST_TICKS || player.done) {
            player.seek(ar.returnTick);
            player.drainEvents();
            renderer.resetFx();
            renderer.setReplay(null);
            player.speed = ar.prevSpeed;
            actionRef.current = null;
            setInReplay(false);
          }
        } else {
          if (events.length > 0 && commentatorRef.current) pushLines(commentatorRef.current.consume(events, player.world.events, false, locate));
          // Music cues: sudden death, knockouts (not too often) and the result.
          for (const e of events) {
            if (e.type === 'suddenDeath') sound.play('suddenDeath', null);
            else if (e.type === 'ko' && player.world.byId.get(e.b)?.kind === 'char' && now - lastKoStingRef.current > 4000) {
              lastKoStingRef.current = now;
              sound.play('ko', isBig(e.b) ? 'down' : null);
            } else if (e.type === 'battleEnd') sound.play(e.v < 0 ? 'draw' : rep.id !== 'local' && e.v !== 0 ? 'lose' : 'win', null);
          }
          // Gatecrashers just burst in: stop for their entrance.
          const crashEv = events.find((e) => e.type === 'crash');
          if (crashEv && !crashRef.current) startCrash(player, renderer, crashEv.s, now);
          // Queue a replay for knockouts and other big moments.
          const pending = actionRef.current && !actionRef.current.active ? actionRef.current : null;
          if (shown && replaysOnRef.current && (pending || (!actionRef.current && (replayCountRef.current < MAX_REPLAYS || events.some((e) => e.type === 'revenge'))))) {
            const world = player.world;
            // The thing responsible: a machine or thrower for hits/landings, the hitter behind a down/KO.
            const sourceOf = (e: BattleEvent): number => {
              const c = e.type === 'downed' || e.type === 'ko' ? world.events[e.cause] : e;
              return c ? (c.type === 'landed' || c.type === 'hit' || c.type === 'crit' || c.type === 'downed' || c.type === 'ko' ? c.a : -1) : -1;
            };
            const fresh = (e: BattleEvent): boolean => {
              if (e.type === 'revenge') return true;
              if (e.t <= coveredRef.current) return false;
              const src = sourceOf(e);
              return !(src >= 0 && (sourceCooldownRef.current.get(src) ?? -1) > e.t);
            };
            const bigs = events.filter(
              (e) =>
                fresh(e) && // The decisive blow, not the bleed-out: replay the hit that downs someone, or a KO
                // that a hit delivered (a timer running out on the floor is nothing to watch).
                ((e.type === 'downed' && player.world.byId.get(e.b)?.kind === 'char') ||
                  (e.type === 'ko' && player.world.byId.get(e.b)?.kind === 'char' && ['hit', 'crit'].includes(player.world.events[e.cause]?.type ?? '') && player.world.events[e.cause]!.t === e.t) ||
                  e.type === 'explosion' ||
          e.type === 'wallBroken' ||
          e.type === 'revenge' ||
                  e.type === 'refereeDown' ||
                  (e.type === 'landed' && e.v >= 14) ||
                  (e.type === 'hit' && e.s === 'body') ||
                  (e.type === 'hit' && ['prop.floor-scrubber', 'prop.forklift'].includes(player.world.byId.get(e.a)?.def ?? ''))),
            );
            for (const big of bigs) {
              const focus = [big.a, big.b].filter((id) => id >= 0 && player.world.byId.get(id)?.kind !== 'prop');
              if (big.type === 'wallBroken') {
        // Everyone the obstacle fell on (or near).
        const [x, y, ww, hh] = player.world.arena.walls[big.b] ?? [0, 0, 0, 0];
        for (const c of player.world.entities) if (c.kind === 'char' && c.x > x - 1500 && c.x < x + ww + 1500 && c.y > y - 2500 && c.y < y + hh + 2500 && !focus.includes(c.id)) focus.push(c.id);
      }
      if (big.type === 'explosion') {
                const p = player.world.byId.get(big.b);
                for (const c of player.world.entities) if (c.kind === 'char' && p && Math.hypot(c.x - p.x, c.y - p.y) < 3500) focus.push(c.id);
              }
              const cur = actionRef.current;
              if (cur && !cur.active) {
                // Merge follow-ups (same machine, or anything within ~3 s) into the pending replay.
                if (big.t - cur.tick > 60) continue;
                cur.endTick = Math.max(cur.endTick, big.t);
                for (const id of focus) if (!cur.focus.includes(id)) cur.focus.push(id);
                cur.startAt = Math.min(cur.startAt + 250, now + 1500);
                if (big.type === 'revenge') cur.dramatic = true;
                continue;
              }
              // Revenge always gets its replay, even past the cap.
              if (cur || (replayCountRef.current >= MAX_REPLAYS && big.type !== 'revenge') || !focus.length) continue;
              replayCountRef.current++;
              actionRef.current = {
                tick: big.t,
                endTick: big.t,
                source: sourceOf(big),
                focus,
                startAt: now + 500,
                returnTick: 0,
                prevSpeed: 1,
                active: false,
                dramatic: big.type === 'revenge',
              };
            }
          }
        }
        if (player.done && !grudgesRecordedRef.current && rep.id === 'local') {
          grudgesRecordedRef.current = true;
          recordGrudges(player.world.events, player.world.byId);
        }
        // The arena's song speeds up as the match heads for its finish, and fades out at the end.
        if (player.done) music.finish();
        else {
          music.play(arenaSong(rep.input.arenaId));
          music.setTempo(matchTempo(player.tick, player.totalTicks));
        }
        setTick(player.tick);
        // Keep going: the result, a moment to take it in, then whatever comes next.
        if (!player.done || actionRef.current || !run.value.on || !canKeepGoing(career.value) || (rep.id !== 'career' && rep.id !== 'friendly')) {
          if (doneAt !== null) setNextIn(null);
          doneAt = null;
        } else {
          doneAt ??= now;
          setNextIn(Math.max(0, Math.ceil((NEXT_MS - (now - doneAt)) / 1000)));
          if (now - doneAt >= NEXT_MS) {
            alive = false;
            stopBeat();
            goOn(player, isFighter);
          }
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
  }, [rep?.input]);

  /** Settle the fight that just ended and set up what comes next: the ladder, or a friendly while it waits for you. */
  const goOn = (player: ReplayPlayer, isFighter: (id: number) => boolean) => {
    let s = career.value;
    if (!rep || !s) return;
    const friendly = rep.id === 'friendly';
    const { events, byId } = player.world;
    const winner = events.find((e) => e.type === 'battleEnd')?.v ?? -1;
    const nameAt = (id: number) => byId.get(id)?.name ?? '';
    const floored = events.filter((e) => e.type === 'downed' && isFighter(e.b) && e.a >= 0 && isFighter(e.a) && byId.get(e.b)!.team === 0 && byId.get(e.a)!.team !== 0).map((e): [string, string] => [nameAt(e.b), nameAt(e.a)]);
    // A gig waits on the ladder's side: it neither moves you up nor counts as a loss there.
    const gig = !!s.pending?.gig;
    logFight({ outcome: winner === 0 ? 'win' : winner < 0 ? 'draw' : 'loss', stage: s.pending?.stage ?? s.stage, friendly: friendly || gig, at: Date.now(), input: rep.input, moment: bestMoment(events, isFighter), floored });
    if (!friendly && s.pending) {
      s = collectResults(s);
      if (!document.hidden) developPhoto(s);
    }
    const waiting = waitingFor(s, run.value.log);
    if (!waiting) {
      queueNextFight(s);
      return;
    }
    // The ladder is waiting for you, and rings once to say so.
    if (!friendly) sound.play(null, 'yours');
    const n = run.value.friendlies;
    run.value = { ...run.value, friendlies: n + 1 };
    const input = friendlyFight(s, n);
    currentReplay.value = { id: 'friendly', input, title: `Team-building · vs ${input.teams[1]!.playerName}`, back: '/career' };
  };

  // With the tab hidden, a career fight carries on for the ears only if you asked for that (keep going, or the corner).
  watch.heart.audible = () => (run.value.on || !!cornerRef.current) && !!rendererRef.current && (!rendererRef.current.sfx.muted || music.enabled);
  useAway(!!watch.corner, (leftAt, ms) => {
    const s = career.value;
    if (s) setRecap(careerRecap(s, run.value.log, leftAt, ms));
  });

  if (loading) return <Empty>Loading replay…</Empty>;
  if (!rep)
    return (
      <Empty>
        No replay selected. Fight someone, open a report, or run a <a href="#/sandbox">Sandbox</a> battle.
      </Empty>
    );
  // Between two fights the last one's player is still here for a moment: it has no say in the new one.
  const p = playerRef.current?.input === rep.input ? playerRef.current : null;
  const total = p?.totalTicks ?? 1;
  const finished = !!p && tick >= total;
  // When the gatecrashers burst in (they're listed from then on).
  const crashTick = p?.world.events.find((e) => e.type === 'crash')?.t ?? Infinity;
  if (!finished) overShownRef.current = false;
  const friendly = rep.id === 'friendly';
  const save = rep.id === 'career' || friendly ? career.value : null;
  const keepOn = !!save && run.value.on;
  // What the ladder is waiting for, once this fight isn't it.
  const waiting = keepOn && friendly ? waitingFor(save, run.value.log) : null;
  const upNext = save ? stageInfo(bundle, save.stage) : null;
  const seek = (t: number) => {
    const player = playerRef.current;
    if (!player) return;
    if (introRef.current) endBossIntro(player.tick);
    if (actionRef.current) {
      if (actionRef.current.active) player.speed = actionRef.current.prevSpeed;
      actionRef.current = null;
      rendererRef.current?.setReplay(null);
      setInReplay(false);
    }
    player.seek(t);
    player.drainEvents();
    rendererRef.current?.resetFx();
    resetCommentary(player);
    setFeed([]);
    setTick(t);
  };
  const toggleSound = () => {
    const r = rendererRef.current;
    if (!r) return;
    r.sfx.setMuted(!r.sfx.muted);
    setMuted(r.sfx.muted);
  };
  // The corner has room for one sound button: it does the fight and the music.
  const allMuted = muted && !music.enabled;
  const toggleAll = () => {
    rendererRef.current?.sfx.setMuted(!allMuted);
    setMuted(!allMuted);
    music.setEnabled(allMuted);
  };
  const standing = (team: number) => p?.world.entities.filter((e) => e.kind === 'char' && e.summonOf < 0 && !e.removed && e.team === team && e.state === 'active').length ?? 0;
  const result = report?.winnerName ? `🏆 ${report.winnerName} wins` : report ? '🤝 Draw' : 'Fight over';
  const ask =
    waiting && save && upNext ? (
      <>
        <p>
          <b>{waiting === 'boss' ? `💼 ${askLine(save.stage, upNext.bossName ?? 'The boss')}` : `🧱 ${upNext.company} beat you ${losingStreak(save.stage, run.value.log)} times running`}</b>
          <small>Busy? The team does team-building till you're ready. Nothing counts.</small>
        </p>
        <button class="go" onClick={() => queueNextFight(save)}>
          {waiting === 'boss' ? 'Take the meeting' : 'Try again'}
        </button>
      </>
    ) : null;

  return (
    <section class="replay">
      {recap && <Recap info={recap} onClose={() => setRecap(null)} />}
      <CornerView
        watch={watch}
        tag={finished ? 'Final' : friendly ? 'Friendly' : upNext?.boss ? 'Boss' : 'Live'}
        head={rep.title}
        line={finished ? `${result}${nextIn !== null ? ` · next in ${nextIn}` : ''}` : rep.input.teams.map((t, i) => `${t.playerName}: ${p ? standing(i) : t.characters.length} up`).join(' · ')}
        muted={allMuted}
        onSound={toggleAll}
      >
        {ask}
      </CornerView>
      <div class="replay-head">
        <button class="ghost small" onClick={() => navigate(rep.back)} aria-label="Back">
          ←
        </button>
        <b class="grow">{rep.title}</b>
        <span class="muted small">
          {nameOf(rep.input.arenaId)} · {(tick / 20).toFixed(1)}s
        </span>
      </div>
      <div class="replay-body">
        <div class="stage-wrap">
          <StageSlot watch={watch} />
          <div class="controls">
            <button
              aria-label={paused ? 'Play' : 'Pause'}
              onClick={() => {
                const player = playerRef.current;
                if (!player) return;
                rendererRef.current?.sfx.unlock();
                if (player.done) {
                  seek(0);
                  player.paused = false;
                  setPaused(false);
                  return;
                }
                player.paused = !paused;
                setPaused(!paused);
              }}
            >
              {finished ? '↺' : paused ? '▶' : '❚❚'}
            </button>
            <input type="range" min={0} max={total} value={tick} aria-label="Timeline" onInput={(e) => seek(Number((e.target as HTMLInputElement).value))} />
            {SPEEDS.map((s) => (
              <button
                class={s === speed ? 'on' : ''}
                onClick={() => {
                  setSpeed(s);
                  if (playerRef.current) playerRef.current.speed = s;
                }}
              >
                {s}×
              </button>
            ))}
            <button onClick={() => seek(total)} aria-label="Skip to end">
              ⏭
            </button>
            <button onClick={toggleSound} aria-label={muted ? 'Sound on' : 'Mute'} class={muted ? '' : 'on'}>
              {muted ? '🔇' : '🔊'}
            </button>
            <button
              class={`replay-toggle ${replaysOn ? 'on' : 'off'}`}
              aria-pressed={replaysOn}
              aria-label={replaysOn ? 'Action replays on: tap to turn off' : 'Action replays off: tap to turn on'}
              title="Slow-motion replays of knockouts and big moments"
              onClick={() => {
                const v = !replaysOn;
                setReplaysOn(v);
                replaysOnRef.current = v;
                notify(v ? '🎬 Action replays on.' : '🎬 Action replays off. Tap 🎬 to bring them back.', v ? 'good' : 'info');
                try {
                  window.localStorage.setItem(REPLAY_KEY, v ? '1' : '0');
                } catch {
                  /* storage unavailable */
                }
              }}
            >
              🎬 {replaysOn ? 'On' : 'Off'}
            </button>
            <CornerButton watch={watch} look="" />
            {canKeepGoing(save) && (
              <button
                class={`replay-toggle ${keepOn ? 'on' : ''}`}
                aria-pressed={keepOn}
                title="Fight after fight by itself. It waits for you before a boss; in a hidden tab it needs the sound on."
                onClick={() => setKeepGoing(!keepOn)}
              >
                🔁 Keep going
              </button>
            )}
            {inReplay && (
              <button
                class="on"
                onClick={() => {
                  // End the replay on the next frame without clearing the commentary feed.
                  if (actionRef.current) actionRef.current.skip = true;
                }}
              >
                Skip replay
              </button>
            )}
          </div>
          {ask && <div class="corner-ask page-ask">{ask}</div>}
          {finished && save && (
            <div
              class="fight-over"
              ref={(el) => {
                // Bring the next step on screen once, when the fight ends.
                if (el && !overShownRef.current) {
                  overShownRef.current = true;
                  el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
                }
              }}
            >
              <b class="fight-over-title">
                {result}
                {friendly && <small class="muted"> · a friendly, so nothing counts</small>}
                {nextIn !== null && <small class="muted"> · next fight in {nextIn}</small>}
              </b>
              <div class="fight-over-actions">
                {nextIn !== null && (
                  <button class="li-btn" onClick={() => setKeepGoing(false)}>
                    ✋ Wait
                  </button>
                )}
                {friendly ? (
                  <button class="li-btn" onClick={() => navigate('/career')}>
                    🏠 Home
                  </button>
                ) : (
                  <button class="li-btn primary big" onClick={() => navigate('/career/results')}>
                    📋 Collect results
                  </button>
                )}
                <button class="li-btn" onClick={() => startNextFight(save)} title="Collect the results and go straight into the next fight">
                  🥊 Next fight
                </button>
              </div>
            </div>
          )}
          <div class={`feed ${finished && save ? 'done' : ''}`} aria-live="polite">
            {feed.length === 0 && <div class="feed-line muted">…</div>}
            {feed.map((l, i) => (
              <div key={l.key} class={`feed-line imp${l.importance} ${i === 0 ? 'fresh' : ''}`}>
                <span class="feed-t">{(l.tick / 20).toFixed(0)}s</span>
                <span>{l.text}</span>
              </div>
            ))}
          </div>
        </div>
        <div class="side">
          {finished && report ? (
            <Card class="report">
              {/* Career fights already say who won in the fight-over bar. */}
              {save ? <h2>📋 Match report</h2> : <h2>{report.winnerName ? `🏆 ${report.winnerName} wins` : 'Draw'}</h2>}
              {report.headline && (
                <p class="headline clickable" onClick={() => seek(Math.max(0, report.headline!.tick - 60))}>
                  “{report.headline.text}”
                </p>
              )}
              <ul class="highlights">
                {report.highlights.map((h) => (
                  <li class="clickable" onClick={() => seek(Math.max(0, h.tick - 60))}>
                    <span class="muted small">{(h.tick / 20).toFixed(0)}s</span> {h.text}
                  </li>
                ))}
              </ul>
              {report.mvp && <p>⭐ MVP: {report.mvp.name}</p>}
              <details>
                <summary>Box score</summary>
                {report.lines.map((l) => (
                  <div class="small">{l}</div>
                ))}
              </details>
            </Card>
          ) : (
            <Card class="report muted small">The battle report appears when the fight ends. Tap ⏭ to skip ahead.</Card>
          )}
          <div class="teams">
            {rep.input.teams.map((t, i) => (
              <div class={`team t${i}`}>
                <b>{t.playerName}</b>
                {t.characters.map((c) => (
                  <div class="small">
                    {c.name} <span class="muted">({nameOf(c.personality)})</span> <CareerChain careers={c.careers} />
                  </div>
                ))}
              </div>
            ))}
            {rep.input.crashers && tick >= crashTick && (
              <div class="team crashers">
                <b>🚨 {nameOf(rep.input.crashers.set)}</b>
                {rep.input.crashers.characters.map((c) => (
                  <div class="small">
                    {c.name} <span class="muted">({nameOf(c.persona ?? '')})</span> <CareerChain careers={c.careers} />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
