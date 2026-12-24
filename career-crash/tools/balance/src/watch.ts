import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FeedDesk, LiveCommentator } from '@cc/commentary';
import type { ContentBundle } from '@cc/content-schema';
import {
  addInfluence,
  addStandings,
  candleInput,
  candleSlotTicks,
  careerSnapshot,
  countriesDef,
  countryKeys,
  difficulty,
  emptyInfluence,
  emptyStandings,
  generatedFighter,
  ladderOpponents,
  sampleTally,
  scoreField,
  sessionInput,
  stageInfo,
  tallyCandle,
  tallySession,
  type LikeTally,
  type MarketSnapshot,
} from '@cc/game-rules';
import { Rng, SIM_VERSION, simulate, TICKS_PER_SECOND, type BattleEvent, type BattleInput } from '@cc/sim';

/**
 * `pnpm balance --watch`: what it's like to leave a show running (13 §2, §9).
 * How long between moments worth looking up for, what the feed says and how
 * often it repeats itself, and whether the hour is decided early. The floors'
 * feeds run through the same desk as their pages, for one viewer who stays the
 * whole hour and follows nobody.
 */
export interface WatchOpts {
  hours: number;
  fights: number;
  /** One show on its own: they're independent, so they can run side by side. */
  only?: 'crypto' | 'incident' | 'career';
}

/** No joke more often than this in an hour (13 §8, phase 0). */
const REPEAT_MAX = 6;
/** Feed lines that call a knockout. */
const KO_LINE = /^(ko|crash_ko|crash_out|first_blood|market_liquidated)/;
/** Moments that make you look up. */
const BIG = new Set(['ko', 'liquidated', 'crash', 'explosion', 'hazardStart', 'revenge', 'rivalry', 'wallBroken']);

const pctl = (xs: number[], p: number): number => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))] ?? 0;
const pct = (n: number, of: number): string => `${Math.round((n * 100) / Math.max(1, of))}%`;

/** Seconds between the moments that make you look up. */
function gaps(events: BattleEvent[], ticks: number): number[] {
  const t = [0, ...events.filter((e) => BIG.has(e.type)).map((e) => e.t), ticks];
  return t.slice(1).flatMap((x, i) => (x > t[i]! ? [(x - t[i]!) / TICKS_PER_SECOND] : []));
}

/** One floor's hours, added up. */
class Floor {
  gaps: number[] = [];
  minutes = 0;
  kos = 0;
  lines = 0;
  distinct: number[] = [];
  worst = { n: 0, joke: '' };
  kinds = new Map<string, number>();
  /** Moments a knockout was called (a liquidation is a knockout with a line of its own, so by tick). */
  called = new Set<string>();
  led = { early: 0, half: 0 };
  margins: number[] = [];
  hours = 0;

  constructor(
    private bundle: ContentBundle,
    private name: string,
    private slotTicks: number,
  ) {}

  /** Play an hour: `slot(i)` sets a fight up; its `tally` adds the result and returns the table so far, best first. */
  hour(slots: number, slot: (i: number) => { input: BattleInput; tally: (out: ReturnType<typeof simulate>) => { id: string; points: number }[] }): void {
    const desk = new FeedDesk();
    const rng = Rng.fromSeed(`watch:${this.name}:${this.hours}`);
    const said = new Map<string, number>();
    const leaders: string[] = [];
    let table: { id: string; points: number }[] = [];
    for (let i = 0; i < slots; i++) {
      const { input, tally } = slot(i);
      const out = simulate(input, this.bundle);
      const ticks = input.endless!.ticks;
      table = tally(out);
      leaders.push(table[0]!.id);
      this.minutes += ticks / TICKS_PER_SECOND / 60;
      this.kos += out.events.filter((e) => e.type === 'ko').length;
      this.gaps.push(...gaps(out.events, ticks));
      const at = i * this.slotTicks;
      const talk = new LiveCommentator(this.bundle, input, desk, at);
      const ran = (joke: string | null | undefined, kind: string, t: number): void => {
        if (!joke) return;
        if (KO_LINE.test(kind)) this.called.add(`${this.hours}:${i}:${t}`);
        this.lines++;
        said.set(joke, (said.get(joke) ?? 0) + 1);
        this.kinds.set(kind, (this.kinds.get(kind) ?? 0) + 1);
      };
      // The page's own lines, as cryptobro/Floor.tsx and incident/Hall.tsx add them.
      const page = (kind: string, t: number, must: boolean): void => {
        const pool = this.bundle.live[kind] ?? [];
        ran(desk.say(pool, rng.int(Math.max(1, pool.length)), at + t, 2, must), kind, t);
      };
      const bells = input.endless!.seats ? ['incident_open', 'incident_recess'] : ['market_open', 'market_breaker'];
      page(bells[0]!, 0, true);
      // Events reach the page a frame at a time; a tick at a time is near enough.
      for (let k = 0; k < out.events.length; ) {
        const from = k;
        while (k < out.events.length && out.events[k]!.t === out.events[from]!.t) k++;
        const batch = out.events.slice(from, k);
        for (const l of talk.consume(batch, out.events)) ran(l.joke, l.kind, l.tick);
        for (const e of batch) {
          if (e.type === 'relist') page('market_relist', e.t, false);
          else if (e.type === 'liquidated') page('market_liquidated', e.t, true);
          else if (e.type === 'walkon') {
            page('incident_walkon', e.t, false);
            if (e.b >= 0) page('incident_out', e.t, false);
          }
        }
      }
      page(bells[1]!, ticks, true);
    }
    const winner = table[0]!.id;
    if (leaders[0] === winner) this.led.early++;
    if (leaders[Math.ceil(slots / 2) - 1] === winner) this.led.half++;
    this.margins.push(table[0]!.points / Math.max(1, table[1]!.points));
    this.distinct.push(said.size);
    for (const [joke, n] of said) if (n > this.worst.n) this.worst = { n, joke };
    this.hours++;
  }

  row(): string {
    const f = (n: number): string => n.toFixed(1);
    return `| ${this.name} | ${f(pctl(this.gaps, 0.5))} / ${f(pctl(this.gaps, 0.95))} / ${f(Math.max(...this.gaps))} s | ${f(this.kos / this.minutes)} | ${f(this.lines / this.minutes)} | ${Math.round(pctl(this.distinct, 0.5))} | ${this.worst.n}× | ${this.led.early}/${this.hours} · ${this.led.half}/${this.hours} | ${pctl(this.margins, 0.5).toFixed(2)}× |`;
  }

  topKinds(): string {
    const lines = [...this.kinds].reduce((n, [k, v]) => n + (KO_LINE.test(k) ? v : 0), 0);
    const top = [...this.kinds].filter(([k]) => !KO_LINE.test(k)).sort((a, b) => b[1] - a[1]).slice(0, 6);
    return `- ${this.name}: ${pct(this.called.size, this.kos)} of knockouts called, ${pct(lines, this.lines)} of the feed. Then: ${top.map(([k, n]) => `${k} ${pct(n, this.lines)}`).join(', ')}. Most repeated: “${this.worst.joke}”`;
  }
}

function crypto(bundle: ContentBundle, hours: number): Floor {
  const def = bundle.markets.find((m) => m.id === 'market.crypto')!;
  const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'crypto-hours.json');
  const floor = new Floor(bundle, 'Trading Floor', candleSlotTicks(def));
  for (const snap of (JSON.parse(readFileSync(file, 'utf8')) as { hours: MarketSnapshot[] }).hours.slice(-hours)) {
    let total = emptyStandings(scoreField(def, snap.coins).map((c) => c.symbol.toUpperCase()));
    floor.hour(12, (i) => {
      const input = candleInput(bundle, def, snap, i);
      return {
        input,
        tally: (out) => {
          const fighters = out.result.characters.map((ch) => ({ id: ch.entityId, team: ch.team, counters: ch.counters }));
          total = addStandings(def, total, tallyCandle(def, input.teams.map((t) => t.playerId), out.events, fighters));
          return total.map((r) => ({ id: r.symbol, points: r.points })).sort((a, b) => b.points - a.points);
        },
      };
    });
  }
  return floor;
}

function summit(bundle: ContentBundle, hours: number): Floor {
  const def = countriesDef(bundle);
  const floor = new Floor(bundle, 'Summit Hall', candleSlotTicks(def));
  for (let h = 0; h < hours; h++) {
    const hour = `2026-08-${String(1 + h).padStart(2, '0')}T${String((h * 5) % 24).padStart(2, '0')}`;
    let table = emptyInfluence(countryKeys(def));
    let prev: LikeTally | undefined;
    floor.hour(12, (i) => {
      const tally = sampleTally(def, hour, i);
      const { input } = sessionInput(bundle, def, hour, i, tally, prev);
      prev = tally;
      return {
        input,
        tally: (out) => {
          table = addInfluence(def, table, tallySession(def, input.teams.map((t) => t.playerId), out.events, input.endless!.ticks));
          return table.map((r) => ({ id: r.key, points: r.points })).sort((a, b) => b.points - a.points);
        },
      };
    });
  }
  return floor;
}

/** Career fights up the ladder: a player at the stage's level with two hires, on Normal. */
function career(bundle: ContentBundle, fights: number): string {
  const normal = difficulty('normal');
  const length: number[] = [];
  const quiet: number[] = [];
  let kos = 0;
  let wins = 0;
  let sudden = 0;
  for (let i = 0; i < fights; i++) {
    const stage = i % 24;
    const info = stageInfo(bundle, stage);
    const rng = Rng.fromSeed(`watch:${i}`);
    const mine = [0, 1, 1].map((d, k) => generatedFighter(bundle, rng, `me-${k}`, Math.max(1, info.level - d), Math.max(1, info.rank - d), normal));
    const input: BattleInput = {
      schemaVersion: 1,
      contentHash: bundle.hash,
      simVersion: SIM_VERSION,
      seed: `watch-${i}`,
      arenaId: info.arenaId,
      mode: 'duel_3v3',
      teams: [
        { playerId: 'you', playerName: 'You', rating: 1000, characters: mine.map((c) => careerSnapshot(bundle, c)) },
        { playerId: 'opp', playerName: 'Them', rating: 1000, characters: ladderOpponents(bundle, `watch-${i}`, stage, normal).map((c) => careerSnapshot(bundle, c)) },
      ],
      modifiers: [],
    };
    const out = simulate(input, bundle);
    length.push(out.result.ticks / TICKS_PER_SECOND);
    quiet.push(...gaps(out.events, out.result.ticks));
    kos += out.events.filter((e) => e.type === 'ko').length;
    if (out.result.winner === 0) wins++;
    if (out.events.some((e) => e.type === 'suddenDeath')) sudden++;
  }
  const s = (p: number): string => `${Math.round(pctl(length, p))} s`;
  return `- Career fights (${fights}): median ${s(0.5)}, 10th to 90th percentile ${s(0.1)} to ${s(0.9)}; ${pctl(quiet, 0.5).toFixed(1)} s between big moments (95th percentile ${pctl(quiet, 0.95).toFixed(1)} s); ${(kos / fights).toFixed(1)} KOs a fight; ${pct(wins, fights)} won, ${pct(sudden, fights)} to sudden death.`;
}

export function watchReport(bundle: ContentBundle, opts: WatchOpts): { text: string; ok: boolean } {
  const wants = (show: WatchOpts['only']): boolean => !opts.only || opts.only === show;
  const floors = [...(wants('crypto') ? [crypto(bundle, opts.hours)] : []), ...(wants('incident') ? [summit(bundle, opts.hours)] : [])];
  const ok = floors.every((f) => f.worst.n <= REPEAT_MAX);
  const text: string[] = [];
  if (floors.length) {
    text.push(
      `Left running for ${opts.hours} hours (Trading Floor: recorded market hours; Summit Hall: sample likes):`,
      '',
      '| Floor | Between big moments (median / 95th / longest) | KOs a minute | Feed lines a minute | Different jokes an hour | Same joke in an hour, at most | Winner already led at 5 · 30 min | Winner over runner-up |',
      '|---|---|---|---|---|---|---|---|',
      ...floors.map((f) => f.row()),
      '',
      ...floors.map((f) => f.topKinds()),
      ok ? `✓ No joke came round more than ${REPEAT_MAX} times in an hour.` : `✗ A joke came round more than ${REPEAT_MAX} times in an hour.`,
    );
  }
  if (wants('career')) text.push(career(bundle, opts.fights));
  return { text: text.join('\n'), ok };
}
