import { useEffect, useState } from 'preact/hooks';
import { bundle } from '@cc/content';
import type { HrNoteDef } from '@cc/content-schema';
import { careerRank, describeHrEffect, describeHrWhen, hrDirection, hrMood, hrNotesOf, RANKS, shortName, unreadHrNotes, type ActiveHrNote, type CareerChar, type WorkTie } from '@cc/game-rules';
import { descOf, nameOf } from '../i18n';
import { navigate } from '../state';
import { Card } from '../ui/components';
import { PuppetView } from './PuppetView';
import { currentCareer, lineup, lineupHr, onGardenLeave, openFile, tiesOf, type CareerSave } from './model';

const TONE: Record<HrNoteDef['tone'], { label: string; cls: string }> = {
  buff: { label: 'Commendation', cls: 'buff' },
  debuff: { label: 'Concern', cls: 'debuff' },
  mixed: { label: 'Mixed feedback', cls: 'mixed' },
};

const arrow = (n: HrNoteDef): string => (hrDirection(n) > 0 ? '▲' : hrDirection(n) < 0 ? '▼' : '◆');

/**
 * The HR notes in effect for one fighter in the next fight, as small chips:
 * read notes say what they do, unread ones only hint (06 §4).
 */
export function HrChips({ cc, active, compact = false }: { cc: CareerChar; active: readonly ActiveHrNote[]; compact?: boolean }) {
  if (!active.length) return null;
  const read = new Set(cc.readNotes ?? []);
  return (
    <div class={`hr-chips ${compact ? 'compact' : ''}`}>
      {active.map(({ note, by }) =>
        read.has(note.id) ? (
          <span class={`hr-chip ${TONE[note.tone].cls}`} title={`${describeHrEffect(bundle, note)} · ${describeHrWhen(bundle, note)}${by.length ? ` (${by.join(', ')})` : ''}`}>
            {arrow(note)} {nameOf(note.id)}
            {compact ? '' : `: ${describeHrEffect(bundle, note)}`}
          </span>
        ) : (
          <span class={`hr-chip unread ${TONE[note.tone].cls}`} title="Open their personnel file to find out">
            📁 {arrow(note)} {compact ? 'File note' : 'Something in their file'}
          </span>
        ),
      )}
    </div>
  );
}

const TIE: Record<WorkTie['kind'], { icon: string; cls: string; label: string }> = {
  friend: { icon: '🤝', cls: 'buff', label: 'Work friends' },
  warm: { icon: '🙂', cls: 'buff', label: 'Getting on' },
  cool: { icon: '😒', cls: 'debuff', label: 'A bit frosty' },
  grudge: { icon: '😤', cls: 'debuff', label: 'Not speaking' },
};

/** What HR has written down about two colleagues. */
const TIE_NOTE: Record<WorkTie['kind'], string> = {
  friend: 'Have picked each other up off the floor often enough to share a kettle.',
  warm: 'Helped each other up at least once. Now nod in the corridor.',
  cool: 'One of them caught an elbow. Both say it was the other.',
  grudge: 'Too many accidents to be accidents. Please seat them apart.',
};

/** The friends and grudges that count, as chips for a staff row; `File` has the rest. */
export function TieChips({ ties, max = 3 }: { ties: readonly WorkTie[]; max?: number }) {
  const strong = ties.filter((t) => t.kind === 'friend' || t.kind === 'grudge');
  if (!strong.length) return null;
  return (
    <div class="hr-chips">
      {strong.slice(0, max).map((t) => (
        <span class={`hr-chip ${TIE[t.kind].cls}`} title={t.company ? `Holds a grudge against ${t.name} of ${t.company}` : `${TIE[t.kind].label}: ${t.name}`}>
          {TIE[t.kind].icon} {t.company ? t.name : shortName(bundle, t.name)}
        </span>
      ))}
      {strong.length > max && <span class="muted small">+{strong.length - max} more</span>}
    </div>
  );
}

/** Personnel File: the character sheet where HR notes are revealed (06 §4). */
export function FileScreen({ save: s, charId }: { save: CareerSave; charId?: string }) {
  const cc = s.chars[charId ?? s.mainId];
  // What was unread when the file was opened gets a "new" stamp for this visit.
  const [fresh] = useState(() => new Set(cc ? unreadHrNotes(bundle, cc).map((n) => n.id) : []));
  useEffect(() => {
    if (cc) openFile(s, cc.c.id);
  }, [cc?.c.id]);
  if (!cc) {
    return (
      <section>
        <p>No such person on the payroll.</p>
        <a href="#/career/squad">Back to your squad</a>
      </section>
    );
  }
  const team = lineup(s);
  const inLineup = team.some((x) => x.c.id === cc.c.id);
  const active = inLineup ? (lineupHr(s, team).get(cc.c.id) ?? []) : [];
  const activeIds = new Map(active.map((a) => [a.note.id, a.by]));
  const mood = hrMood(active) ?? 'neutral';
  const ties = tiesOf(s, cc);
  const grudges = ties.filter((t) => t.company);
  const me = shortName(bundle, cc.c.name);
  const leave = onGardenLeave(s).some((x) => x.c.id === cc.c.id);
  const cid = currentCareer(cc);
  const status = cc.c.id === s.mainId ? 'Founder' : leave ? '🌷 On Garden Leave' : '💼 In the squad';
  return (
    <section>
      <button class="li-btn small" onClick={() => navigate('/career/squad')}>
        ← Squad
      </button>
      <div class="hr-folder">
        <div class="hr-tab">PERSONNEL FILE · CONFIDENTIAL</div>
        <div class="row hr-head">
          <PuppetView careerId={cid} personality={cc.c.personality} appearance={cc.c.appearance} size={150} mood={mood} voiceId={cc.c.id} />
          <div class="grow">
            <h1>{cc.c.name}</h1>
            <p class="lead">
              {RANKS[careerRank(cc, cid) - 1]} {nameOf(cid)} · Lv {cc.c.level}
            </p>
            <div class="hr-facts small">
              <span>
                <b>Status:</b> {status}
              </span>
              <span>
                <b>Personality:</b> {nameOf(cc.c.personality)}
              </span>
              <span>
                <b>Employment history:</b> {cc.c.careers.map((x) => nameOf(x)).join(' → ')}
              </span>
              {cc.c.traits.length > 0 && (
                <span>
                  <b>Earned on the job:</b> {cc.c.traits.map((t) => nameOf(t)).join(', ')}
                </span>
              )}
            </div>
            {mood !== 'neutral' && <p class="hr-warning small">⚠️ Not happy with the current line-up. See the notes marked "in effect".</p>}
          </div>
        </div>

        <Card class="hr-section">
          <h2>Grudges and friendships</h2>
          {ties.length === 0 && <p class="muted small">Nothing on file. Give it a week.</p>}
          {ties
            .filter((t) => !t.company)
            .map((t) => (
              <div class={`hr-note ${TIE[t.kind].cls}`}>
                <div class="hr-note-head">
                  <b>
                    {TIE[t.kind].icon} {t.name}
                  </b>
                  <span class={`hr-stamp ${TIE[t.kind].cls}`}>{TIE[t.kind].label}</span>
                </div>
                <div class="small">
                  {nameOf(t.career)}. {TIE_NOTE[t.kind]}
                </div>
              </div>
            ))}
          {grudges.length > 0 && (
            <div class="hr-note debuff">
              <div class="hr-note-head">
                <b>{TIE.grudge.icon} Would like a word with</b>
                <span class="hr-stamp debuff">Grudges</span>
              </div>
              <ul class="small hr-grudges">
                {grudges.map((t) => (
                  <li>
                    <b>{t.name}</b>, {nameOf(t.career)} at {t.company}
                  </li>
                ))}
              </ul>
              <div class="small">
                They floored {me}. If they meet again, {me} goes looking for them first.
              </div>
            </div>
          )}
        </Card>

        {cc.c.careers.map((career) => (
          <Card class="hr-section">
            <h2>HR notes: {nameOf(career)}</h2>
            {hrNotesOf(bundle, [career]).map((n) => {
              const by = activeIds.get(n.id);
              return (
                <div class={`hr-note ${TONE[n.tone].cls}`}>
                  <div class="hr-note-head">
                    <b>
                      {arrow(n)} {nameOf(n.id)}
                    </b>
                    <span class={`hr-stamp ${TONE[n.tone].cls}`}>{TONE[n.tone].label}</span>
                    {fresh.has(n.id) && <span class="hr-stamp new">New</span>}
                  </div>
                  <p class="hr-desc">“{descOf(n.id)}”</p>
                  <div class="small">
                    <b>When:</b> {describeHrWhen(bundle, n)} · <b>Effect:</b> {describeHrEffect(bundle, n)}
                  </div>
                  {by && <div class="hr-live small">● In effect next fight{by.length ? ` (${by.join(', ')})` : ''}</div>}
                </div>
              );
            })}
          </Card>
        ))}
        <p class="muted small">HR notes only apply in career fights. Opening the file is the only way to read them; new careers bring new notes.</p>
      </div>
    </section>
  );
}
