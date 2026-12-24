import { bundle } from '@cc/content';
import { stageInfo } from '@cc/game-rules';
import type { RecapInfo } from '../watch/Recap';
import { liveLine } from '../watch/lines';
import { losingStreak, waitingFor, type LoggedFight } from './keep-going';
import { companyName, type CareerSave } from './model';

/** Who floored whom most often, if it happened more than once. */
function worstMatchup(fights: readonly LoggedFight[]): { name: string; by: string; n: number } | null {
  const count = new Map<string, { name: string; by: string; n: number }>();
  for (const f of fights) {
    if (f.friendly) continue;
    for (const [name, by] of f.floored) {
      const row = count.get(`${name}|${by}`) ?? { name, by, n: 0 };
      row.n++;
      count.set(`${name}|${by}`, row);
    }
  }
  const top = [...count.values()].sort((a, b) => b.n - a.n)[0];
  return top && top.n > 1 ? top : null;
}

/** What to say about the fights since `leftAt` (13 §6): what waits for you first, then how it went. Null if nothing happened. */
export function careerRecap(s: CareerSave, log: readonly LoggedFight[], leftAt: number, ms: number): RecapInfo | null {
  const fights = log.filter((f) => f.at >= leftAt);
  if (!fights.length) return null;
  const ladder = fights.filter((f) => !f.friendly);
  const friendlies = fights.length - ladder.length;
  const info = stageInfo(bundle, s.stage);
  const waiting = waitingFor(s, log);
  const lines: string[] = [];
  const won = ladder.filter((f) => f.outcome === 'win').length;
  const lost = ladder.filter((f) => f.outcome === 'loss').length;
  if (waiting === 'boss') lines.push(liveLine('away_career_boss', { boss: info.bossName ?? 'The boss' }));
  else if (waiting === 'stuck') lines.push(liveLine('away_career_stuck', { company: info.company, n: losingStreak(s.stage, log) }));
  if (ladder.length > 1) lines.push(liveLine('away_career_score', { n: ladder.length, w: won, l: lost }));
  const worst = worstMatchup(fights);
  if (worst) lines.push(liveLine('away_career_grudge', worst));
  if (won) lines.push(liveLine('away_career_climb', { company: companyName(s), stage: s.stage + 1, cash: `💵 ${s.cash}` }));
  if (friendlies > 1) lines.push(liveLine('away_career_friendly', { n: friendlies }));
  // The pile-up with the most people in it; ladder fights before friendlies.
  const best = fights.filter((f) => f.moment).sort((a, b) => b.moment!.kos - a.moment!.kos || Number(a.friendly) - Number(b.friendly) || b.at - a.at)[0];
  return { ms, lines: lines.slice(0, 3), ...(best ? { replay: { input: best.input, moment: best.moment! } } : {}) };
}
