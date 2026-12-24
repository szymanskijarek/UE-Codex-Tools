import { bundle } from '@cc/content';
import { stageInfo } from '@cc/game-rules';
import { createBattle, simulate, type BattleEvent } from '@cc/sim';
import { describe, expect, it } from 'vitest';
import { canKeepGoing, friendlyFight, losingStreak, run, STUCK_AFTER, waitingFor, type LoggedFight } from '../src/career/keep-going';
import { career, collectResults, draftCharacter, prepareFight, skipIntro, startCareer, type CareerSave } from '../src/career/model';
import { careerRecap } from '../src/career/recap';
import { CueDesk } from '../src/watch/cues';
import { bestMoment, spotlight } from '../src/watch/moment';

const cur = (): CareerSave => career.value!;

function newCareer(): void {
  startCareer(draftCharacter('keep-going-test', 'career.janitor'), 'normal', { adjective: 0, noun: 0, suffix: 0 } as never);
  skipIntro(cur());
}

const fight = (o: Partial<LoggedFight>): LoggedFight => ({ outcome: 'win', stage: 0, friendly: false, at: 0, input: null as never, moment: null, floored: [], ...o });

describe('keep going (13 §8, phase 1)', () => {
  it('waits for the player before a boss and after losing a stage too often, not otherwise', () => {
    newCareer();
    expect(canKeepGoing(cur())).toBe(true);
    const s = { ...cur(), stage: 1 };
    expect(waitingFor(s, [])).toBeNull();
    expect(waitingFor({ ...s, stage: 3 }, [])).toBe('boss');
    const lost = Array.from({ length: STUCK_AFTER }, () => fight({ outcome: 'loss', stage: 1 }));
    expect(waitingFor(s, lost.slice(1))).toBeNull();
    expect(waitingFor(s, lost)).toBe('stuck');
    // Friendlies in between don't count, a win or another stage ends the streak.
    expect(losingStreak(1, [...lost, fight({ friendly: true, stage: 1 })])).toBe(STUCK_AFTER);
    expect(losingStreak(1, [...lost, fight({ stage: 1 })])).toBe(0);
    expect(losingStreak(2, lost)).toBe(0);
  });

  it('friendlies: always another one, never a boss, never the same twice running, and nothing is saved', () => {
    newCareer();
    const s = { ...cur(), stage: 7 };
    const before = JSON.stringify(cur());
    const seen = new Set<string>();
    for (let n = 0; n < 12; n++) {
      const input = friendlyFight(s, n);
      expect(simulate(input, bundle).result.characters.length).toBeGreaterThan(1);
      for (const c of input.teams[1]!.characters) expect(bundle.careers.find((x) => x.id === c.careers[0])?.boss).toBeFalsy();
      seen.add(`${input.arenaId}|${input.teams[1]!.characters.map((c) => c.name).join()}`);
    }
    expect(seen.size).toBeGreaterThan(9);
    expect(JSON.stringify(cur())).toBe(before);
  });

  it('left alone for an hour of fights it never stops, and never meets a boss by itself', () => {
    newCareer();
    const log: LoggedFight[] = [];
    let ticks = 0;
    let friendlies = 0;
    while (ticks < 60 * 60 * 20) {
      const s = cur();
      const friendly = waitingFor(s, log) !== null;
      const input = friendly ? friendlyFight(s, friendlies++) : prepareFight(s);
      if (!friendly) expect(stageInfo(bundle, s.stage).boss).toBe(false);
      const out = simulate(input, bundle);
      expect(out.result.ticks).toBeGreaterThan(0);
      ticks += out.result.ticks + 9 * 20;
      if (!friendly) collectResults(s);
      log.push(fight({ friendly, stage: s.stage, outcome: out.result.winner === 0 ? 'win' : out.result.winner < 0 ? 'draw' : 'loss' }));
    }
    expect(friendlies).toBeGreaterThan(5);
    expect(waitingFor(cur(), log)).not.toBeNull();
    expect(run.value.on).toBe(false);
  });
});

describe('while you were working (13 §6)', () => {
  it('three lines at most, what waits for you first, and one replay: the biggest pile-up', () => {
    newCareer();
    const s = { ...cur(), stage: 3 };
    const small = { from: 10, to: 12, ids: [1], kos: 1 };
    const big = { from: 99, to: 120, ids: [1, 2], kos: 3 };
    const log = [
      fight({ at: 50, stage: 0, moment: { ...big, kos: 5 } }),
      fight({ at: 100, stage: 0, moment: small, floored: [['Joao', 'Clive Costa']] }),
      fight({ at: 200, stage: 1, outcome: 'loss', moment: big, floored: [['Joao', 'Clive Costa']] }),
      fight({ at: 300, stage: 1, moment: small }),
      fight({ at: 400, friendly: true }),
    ];
    const r = careerRecap(s, log, 60, 12 * 60_000)!;
    expect(r.lines).toHaveLength(3);
    expect(r.lines[0]).toContain(stageInfo(bundle, 3).bossName!);
    expect(r.lines[2]).toMatch(/Clive Costa.*Joao|Joao.*Clive Costa/);
    expect(r.replay!.moment).toBe(big);
    for (const l of r.lines) expect(l).not.toMatch(/[{}]|undefined/);
    expect(careerRecap(s, log, 500, 1)).toBeNull();
  });

  it('the best moment is where most fighters go down together; between equals, the better story', () => {
    const ko = (t: number, b: number): BattleEvent => ({ t, type: 'ko', a: 9, b, v: 0, s: '', cause: -1 }) as BattleEvent;
    const isFighter = (id: number) => id < 50;
    expect(bestMoment([], isFighter)).toBeNull();
    expect(bestMoment([ko(10, 77)], isFighter)).toBeNull();
    const m = bestMoment([ko(10, 1), ko(500, 2), ko(520, 3), ko(900, 4)], isFighter)!;
    expect(m).toEqual({ from: 500, to: 520, ids: [2, 9, 3], kos: 2 });
    const boom = { ...ko(8, 1), type: 'explosion' } as BattleEvent;
    expect(bestMoment([boom, ko(10, 1), ko(500, 2)], isFighter)!.from).toBe(10);
  });

  it('the camera goes to the biggest group that went down in one place, not between two', () => {
    const ko = (t: number, b: number, a: number): BattleEvent => ({ t, type: 'ko', a, b, v: 0, s: '', cause: -1 }) as BattleEvent;
    const where: Record<number, [number, number]> = { 1: [1000, 1000], 2: [15000, 8000], 3: [16000, 9000], 8: [15500, 8500], 9: [1500, 1000] };
    const at = (id: number) => (where[id] ? { x: where[id][0], y: where[id][1] } : null);
    const events = [ko(100, 1, 9), ko(110, 2, 8), ko(120, 3, 9), ko(400, 1, 8)];
    const m = bestMoment(events, () => true)!;
    expect(m.kos).toBe(3);
    expect(spotlight(m, events, at)).toEqual({ ids: [2, 3, 8], kos: 2 });
    // Nobody to be found: as the moment had it.
    expect(spotlight(m, events, () => null)).toEqual({ ids: m.ids, kos: 3 });
  });

  it('finds one in a real fight', () => {
    newCareer();
    const b = createBattle(prepareFight(cur()), bundle);
    while (!b.done()) b.step();
    const m = bestMoment(b.world.events, (id) => b.world.byId.get(id)?.kind === 'char')!;
    expect(m.kos).toBeGreaterThan(0);
    expect(m.to).toBeLessThanOrEqual(b.world.tick);
  });
});

describe('cues (13 §6)', () => {
  it('are rare enough to mean something', () => {
    const d = new CueDesk();
    expect(d.ring('down', 0)).toBe(true);
    expect(d.ring('yours', 1000)).toBe(false);
    expect(d.ring('yours', 6000)).toBe(true);
    let n = 0;
    for (let t = 10_000; t < 310_000; t += 500) if (d.ring('down', t)) n++;
    expect(n).toBeLessThanOrEqual(12);
  });
});
