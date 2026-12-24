import { bundle } from '@cc/content';
import { sessionInput, tallySession, type Influence } from '@cc/game-rules';
import { createBattle } from '@cc/sim';
import { bestMoment, type Moment } from '../watch/moment';
import { soon } from '../watch/metronome';
import { DEF } from './countries';
import { fallbackTally, frozenTally } from './likes';

/** Ticks simulated per slice, so working out earlier sessions never blocks the page for long. */
const SLICE_TICKS = 500;

/**
 * The hour's finished sessions (09 §5.3), simulated headless in the
 * background, in the order given, on the likes each was frozen with, with the
 * best moment of each. Returns a cancel function.
 */
export function tallyPastSessions(hour: string, sessions: number[], onSession: (session: number, rows: Influence[], best: Moment | null) => void): () => void {
  let cancelled = false;
  let at = 0;
  let battle: ReturnType<typeof createBattle> | null = null;
  let keys: string[] = [];
  let ticks = 0;
  const slice = () => {
    if (cancelled || at >= sessions.length) return;
    const session = sessions[at]!;
    if (!battle) {
      const tally = (s: number) => frozenTally(hour, s) ?? fallbackTally(hour, s);
      const { input } = sessionInput(bundle, DEF, hour, session, tally(session), session > 0 ? tally(session - 1) : undefined);
      keys = input.teams.map((t) => t.playerId);
      ticks = input.endless!.ticks;
      battle = createBattle(input, bundle);
    }
    for (let i = 0; i < SLICE_TICKS && !battle.done(); i++) battle.step();
    if (battle.done()) {
      const { events, byId } = battle.world;
      onSession(session, tallySession(DEF, keys, events, ticks), bestMoment(events, (id) => byId.get(id)?.kind === 'char' && byId.get(id)!.summonOf < 0));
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
