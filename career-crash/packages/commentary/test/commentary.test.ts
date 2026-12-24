import { bundle } from '@cc/content';
import { generateRecruit, toSnapshot } from '@cc/game-rules';
import { Rng, SIM_VERSION, simulate, type BattleInput } from '@cc/sim';
import { describe, expect, it } from 'vitest';
import { buildReport, FeedDesk, FLOOR_PACE, LiveCommentator } from '../src/index';

function input(seed: string): BattleInput {
  const rng = Rng.fromSeed(seed);
  const team = (id: string) => ({ playerId: id, playerName: `Team ${id}`, rating: 1000, characters: [0, 1, 2].map((i) => toSnapshot(generateRecruit(bundle, rng, `${id}${i}`))) });
  return { schemaVersion: 1, contentHash: bundle.hash, simVersion: SIM_VERSION, seed, arenaId: 'arena.supermarket', mode: 'duel_3v3', teams: [team('A'), team('B')], modifiers: [] };
}

describe('commentary', () => {
  it('is deterministic for the same battle', () => {
    const i = input('c1');
    const out = simulate(i, bundle);
    expect(buildReport(bundle, i, out)).toEqual(buildReport(bundle, i, simulate(i, bundle)));
  });

  it('produces a headline and fills every template slot', () => {
    let headlines = 0;
    for (let k = 0; k < 20; k++) {
      const i = input(`c-${k}`);
      const rep = buildReport(bundle, i, simulate(i, bundle));
      if (rep.headline) headlines++;
      for (const m of [rep.headline, ...rep.highlights]) if (m) expect(m.text).not.toMatch(/\{\w+\}/);
      expect(rep.lines).toHaveLength(6);
    }
    expect(headlines).toBeGreaterThan(15);
  });
});

describe('live commentary', () => {
  it('produces a steady, fully-filled feed and is deterministic', async () => {
    const { LiveCommentator } = await import('../src/live');
    for (let k = 0; k < 10; k++) {
      const i = input(`live-${k}`);
      const out = simulate(i, bundle);
      const a = new LiveCommentator(bundle, i).consume(out.events, out.events);
      const b = new LiveCommentator(bundle, i).consume(out.events, out.events);
      expect(a).toEqual(b);
      const seconds = out.result.ticks / 20;
      expect(a.length).toBeGreaterThan(seconds / 4);
      for (const l of a) expect(l.text).not.toMatch(/\{\w+\}|^[a-z]/);
      expect(a.some((l) => l.importance === 3)).toBe(true);
    }
  });

  it('every bark and live template kind referenced by the client exists', () => {
    for (const k of ['bark_hurt', 'bark_attack', 'bark_ko_win', 'bark_ally_down', 'bark_burning', 'bark_panic', 'bark_win', 'intro', 'ko', 'ability', 'end_win']) {
      expect(bundle.live[k]?.length, k).toBeGreaterThan(0);
    }
  });
});

describe('the feed desk (13 §2)', () => {
  const HOUR = 72_000;

  it('an hour of non-stop news: about a dozen lines a minute, no joke more than six times', () => {
    const desk = new FeedDesk();
    const rng = Rng.fromSeed('desk');
    const pools = Array.from({ length: 40 }, (_, p) => Array.from({ length: 6 }, (_, i) => `joke ${p}.${i}`));
    const said = new Map<string, number[]>();
    for (let t = 0; t < HOUR; t += 7) {
      const line = desk.say(pools[rng.int(pools.length)], rng.int(6), t, rng.chance(3000) ? 3 : 2);
      if (line) said.set(line, [...(said.get(line) ?? []), t]);
    }
    const lines = [...said.values()].flat();
    expect(lines.length / 60).toBeGreaterThan(8);
    expect(lines.length / 60).toBeLessThan(20);
    for (const times of said.values()) {
      expect(times.length).toBeLessThanOrEqual(6);
      times.slice(1).forEach((t, i) => expect(t - times[i]!).toBeGreaterThanOrEqual(FLOOR_PACE.rest));
    }
  });

  it('bigger news may follow sooner; news that must go out always does, with the longest-rested line', () => {
    const desk = new FeedDesk();
    expect(desk.say(['a'], 0, 0, 2)).toBe('a');
    expect(desk.say(['b'], 0, FLOOR_PACE.gap[3], 2)).toBeNull();
    expect(desk.say(['b'], 0, FLOOR_PACE.gap[3], 3)).toBe('b');
    expect(desk.hasRoom(1, HOUR)).toBe(false);
    const bells = ['x', 'y'];
    expect([0, 1, 2, 3].map((t) => desk.say(bells, 0, 1000 + t, 2, true))).toEqual(['x', 'y', 'x', 'y']);
    expect(desk.say(undefined, 0, HOUR, 3)).toBeNull();
  });

  it('keeps a joke resting from one fight to the next, quotes included', () => {
    const desk = new FeedDesk();
    const said = new Map<string, number>();
    let lines = 0;
    let ticks = 0;
    for (let k = 0; k < 8; k++) {
      const i = input(`desk-${k}`);
      const out = simulate(i, bundle);
      for (const l of new LiveCommentator(bundle, i, desk, ticks).consume(out.events, out.events)) {
        lines++;
        expect(l.importance).toBeGreaterThan(1);
        expect(l.kind.startsWith('end_')).toBe(false);
        expect(l.text).not.toMatch(/\{\w+\}/);
        const at = ticks + l.tick;
        if (said.has(l.joke!)) expect(at - said.get(l.joke!)!).toBeGreaterThanOrEqual(FLOOR_PACE.rest);
        said.set(l.joke!, at);
      }
      ticks += out.result.ticks;
    }
    expect(lines).toBeGreaterThan(20);
    expect(lines / (ticks / 1200)).toBeLessThan(20);
  });
});
