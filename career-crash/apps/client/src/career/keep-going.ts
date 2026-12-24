import { signal } from '@preact/signals';
import { bundle } from '@cc/content';
import { careerSnapshot, difficulty, ladderOpponents, STAGES_PER_ARENA, stageInfo } from '@cc/game-rules';
import { Rng, SIM_VERSION, type BattleInput } from '@cc/sim';
import type { Moment } from '../watch/moment';
import { canApply, companyName, lineup, type CareerSave } from './model';

/**
 * "Keep going" (13 §8, phase 1): career fights that follow one another by
 * themselves, so career mode can be left on. The ladder waits for you where a
 * decision is yours: before a boss, and after losing the same stage too
 * often. The show doesn't wait: the team fills in with friendlies, which
 * change nothing at all.
 */

/** Losses in a row on one stage before the ladder waits for you. */
export const STUCK_AFTER = 3;

/** Why the ladder is waiting for you. */
export type Waiting = 'boss' | 'stuck';

export interface LoggedFight {
  outcome: 'win' | 'draw' | 'loss';
  stage: number;
  friendly: boolean;
  /** When it ended (ms). */
  at: number;
  input: BattleInput;
  moment: Moment | null;
  /** Our people floored, by whom: [name, by]. */
  floored: [string, string][];
}

export interface Run {
  on: boolean;
  /** The last fights of this run, oldest first. */
  log: LoggedFight[];
  /** Friendlies so far: seeds the next one. */
  friendlies: number;
}

/** Lasts as long as the page is open: closed means closed (13 §3). */
export const run = signal<Run>({ on: false, log: [], friendlies: 0 });

const LOG_MAX = 60;

export function setKeepGoing(on: boolean): void {
  run.value = { ...run.value, on };
}

export function logFight(f: LoggedFight): void {
  run.value = { ...run.value, log: [...run.value.log, f].slice(-LOG_MAX) };
}

/** Ladder losses in a row on the stage we're on now. */
export function losingStreak(stage: number, log: readonly LoggedFight[]): number {
  let n = 0;
  for (const f of [...log].reverse()) {
    if (f.friendly) continue;
    if (f.stage !== stage || f.outcome !== 'loss') break;
    n++;
  }
  return n;
}

/** What's waiting for the player's say-so, or null when the ladder can go on by itself. */
export function waitingFor(s: CareerSave, log: readonly LoggedFight[]): Waiting | null {
  if (stageInfo(bundle, s.stage).boss) return 'boss';
  return losingStreak(s.stage, log) >= STUCK_AFTER ? 'stuck' : null;
}

/** Is there a ladder to keep going on yet? */
export const canKeepGoing = (s: CareerSave | null): s is CareerSave => !!s && canApply(s);

/**
 * A friendly: your line-up against a side about as strong as the stage you're
 * on, somewhere you've been or are about to go. Nothing is saved: no pay, no
 * XP, no grudges, and nobody to pay for (temps stay home).
 */
export function friendlyFight(s: CareerSave, n: number): BattleInput {
  const seed = `${s.seed}:friendly:${s.stage}:${n}`;
  const rng = Rng.fromSeed(seed);
  // Any earlier stage of this chapter or the last, never a boss: those are worth waiting for.
  const from = Math.max(0, s.stage - STAGES_PER_ARENA);
  const stages = Array.from({ length: s.stage - from + 1 }, (_, i) => from + i).filter((x) => !stageInfo(bundle, x).boss);
  const stage = stages[rng.int(stages.length)] ?? 0;
  const chapters = Math.floor(s.stage / STAGES_PER_ARENA) + 2;
  const arena = stageInfo(bundle, rng.int(chapters) * STAGES_PER_ARENA);
  return {
    schemaVersion: 1,
    contentHash: bundle.hash,
    simVersion: SIM_VERSION,
    seed,
    arenaId: arena.arenaId,
    mode: 'duel_3v3',
    teams: [
      { playerId: 'you', playerName: companyName(s), rating: 1000, characters: lineup(s).filter((c) => !c.temp).map((c) => careerSnapshot(bundle, c)) },
      { playerId: 'opp', playerName: stageInfo(bundle, stage).company, rating: 1000, characters: ladderOpponents(bundle, seed, stage, difficulty(s.difficulty)).map((c) => careerSnapshot(bundle, c)) },
    ],
    modifiers: [],
  };
}
