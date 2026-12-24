import { bundle } from '@cc/content';
import type { MarketDef } from '@cc/content-schema';
import { candleInput, tallyCandle, type MarketSnapshot, type Standing } from '@cc/game-rules';
import { createBattle } from '@cc/sim';
import { bestMoment, type Moment } from '../watch/moment';
import { soon } from '../watch/metronome';

/** Ticks simulated per slice, so working out earlier candles never blocks the page for long. */
const SLICE_TICKS = 500;

/** Fighters of a world, for tallying: one contender per team, critters and the referee left out. */
export function fightersOf(world: { entities: { id: number; kind: string; team: number; summonOf: number; counters: { damageDealt: number } }[] }, teams: number) {
  return world.entities.filter((e) => e.kind === 'char' && e.summonOf < 0 && e.team >= 0 && e.team < teams);
}

/**
 * The standings of the hour's finished candles (08 §4.2), simulated headless
 * in the background, in the order given, with the best moment of each. Until
 * the hourly worker publishes them with the snapshot, the page works out the
 * ones it wasn't open for. Returns a cancel function.
 */
export function tallyPastCandles(def: MarketDef, snapshot: MarketSnapshot, candles: number[], onCandle: (candle: number, rows: Standing[], best: Moment | null) => void): () => void {
  let cancelled = false;
  let at = 0;
  let battle: ReturnType<typeof createBattle> | null = null;
  let symbols: string[] = [];
  const slice = () => {
    if (cancelled || at >= candles.length) return;
    const candle = candles[at]!;
    if (!battle) {
      const input = candleInput(bundle, def, snapshot, candle);
      symbols = input.teams.map((t) => t.playerId);
      battle = createBattle(input, bundle);
    }
    for (let i = 0; i < SLICE_TICKS && !battle.done(); i++) battle.step();
    if (battle.done()) {
      const fighters = fightersOf(battle.world, symbols.length);
      const ids = new Set(fighters.map((e) => e.id));
      onCandle(candle, tallyCandle(def, symbols, battle.world.events, fighters), bestMoment(battle.world.events, (id) => ids.has(id)));
      battle = null;
      at++;
    }
    soon(slice);
  };
  soon(slice);
  return () => {
    cancelled = true;
  };
}
