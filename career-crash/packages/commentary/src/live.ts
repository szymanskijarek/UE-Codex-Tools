/**
 * Live commentary (02 §11): turns battle events into a running feed while a
 * replay plays. Lines come from `data/live.json` templates; importance-based
 * throttling keeps roughly one line every second or two, with big moments
 * always getting through. Deterministic for a given battle seed.
 */
import type { ContentBundle } from '@cc/content-schema';
import { layoutArena, Rng, type BattleEvent, type BattleInput } from '@cc/sim';
import type { FeedDesk } from './feed';

export interface LiveLine {
  tick: number;
  text: string;
  kind: string;
  importance: 1 | 2 | 3;
  actors: number[];
  /** The line before names go in: what a viewer would recognise as the same joke. */
  joke?: string;
}

interface Info {
  name: string;
  job: string;
  careers: string[];
  team: number;
  kind: 'char' | 'prop' | 'npc' | 'summon';
  def: string;
}

const MIN_GAP: Record<1 | 2 | 3, number> = { 1: 30, 2: 12, 3: 0 };
const BIG_STATUS = new Set(['status.burning', 'status.electrified', 'status.knocked-down', 'status.caffeinated', 'status.foamed', 'status.lectured']);

export class LiveCommentator {
  private info = new Map<number, Info>();
  private rng: Rng;
  private lastTick = -1000;
  private lastKind = '';
  private sameTick = 0;
  private firstBlood = false;
  private lastPlace = -1;
  private used = new Map<string, number>();

  /**
   * With a `desk` (floors that never stop), the desk sets the pace and rests
   * the jokes; `deskAt` is the desk's time at this battle's tick 0.
   */
  constructor(
    private bundle: ContentBundle,
    private input: BattleInput,
    private desk?: FeedDesk,
    private deskAt = 0,
  ) {
    this.rng = Rng.fromSeed(input.seed).fork('live');
  }

  /** Friendly name of obstacle (wall index) `i` in this battle's layout. */
  private obstacleName(i: number): string {
    const arena = this.bundle.arenas.find((a) => a.id === this.input.arenaId);
    if (!arena) return 'shelf';
    const art = layoutArena(arena, this.input.seed).obstacles.filter((o) => !o.belt)[i - arena.walls.length]?.art ?? '';
    const NAMES: Record<string, string> = { 'gondola-shelf': 'shelf', 'fridge-wall': 'fridge wall', 'chest-freezer': 'freezer', 'produce-stand': 'fruit stand', 'cubicle-cluster': 'cubicle', 'bench-desks': 'row of desks', 'filing-cabinets': 'filing cabinet', 'pallet-rack': 'pallet rack', 'crate-stack': 'stack of crates', 'cage-pallet': 'cage', 'drum-rack': 'oil drum rack', 'news-kiosk': 'news kiosk', 'coffee-kiosk': 'coffee kiosk', 'ticket-booth': 'ticket booth', 'timetable-board': 'timetable', 'station-bench': 'bench', 'ticket-gates': 'ticket gates', 'diner-booth': 'booth', 'diner-table': 'table', 'diner-counter': 'counter', 'diner-pass': 'kitchen pass', 'brick-stack': 'brick stack', 'rebar-bundle': 'rebar pile', 'jersey-barrier': 'barrier', 'site-cabin': 'site cabin', 'shipping-container': 'shipping container', 'dock-crane': 'crane', 'bollards': 'bollard', 'check-in-desk': 'check-in desk', 'baggage-carousel': 'baggage carousel', 'security-scanner': 'security scanner', 'gate-seats': 'row of seats', 'nurses-station': "nurses' station", 'hospital-bed': 'hospital bed', 'mri-scanner': 'MRI scanner', 'ward-screen': 'ward screen', 'hotel-reception': 'reception desk', 'bellhop-cart': 'luggage cart', 'lobby-sofa': 'sofa', 'lobby-fountain': 'fountain', 't-rex': 'T. rex', 'marble-statue': 'statue', 'display-case': 'display case', 'info-kiosk': 'info kiosk', 'scenery-flat': 'scenery', 'costume-rack': 'costume rack', 'lighting-desk': 'lighting desk', 'prop-trunk': 'prop trunk' };
    return NAMES[art] ?? (art.replace(/-/g, ' ') || 'shelf');
  }

  private nm(id: string): string {
    return (this.bundle.locale[`${id}.name`] ?? id.replace(/^[a-z]+\./, '').replace(/-/g, ' ')).toLowerCase();
  }

  private who(id: number): Info | undefined {
    return this.info.get(id);
  }

  private label(id: number): string {
    const i = this.info.get(id);
    if (!i) return 'someone';
    if (i.kind === 'npc') return 'the referee';
    if (i.kind === 'prop' || i.kind === 'summon') return `the ${this.nm(i.def)}`;
    const plain = this.plainName(i.name);
    const first = plain.split(' ')[0]!;
    // Two fighters with the same first name: use first and last name so lines stay unambiguous.
    let dup = 0;
    for (const o of this.info.values()) if (o.kind === 'char' && this.plainName(o.name).split(' ')[0] === first) dup++;
    return dup > 1 ? plain : first;
  }

  /** "Dr Self-Made Andrew White, MBA" → "Andrew White": titles are for profiles, not commentary (same rule as game-rules shortName). */
  private plainName(name: string): string {
    let rest = name.split(',')[0]!.trim();
    for (let again = true; again; ) {
      again = false;
      for (const p of this.bundle.names.prefixes) {
        if (rest.startsWith(`${p} `)) {
          rest = rest.slice(p.length + 1);
          again = true;
        }
      }
    }
    return rest || name;
  }

  intro(): LiveLine {
    return this.make(0, 'intro', 3, {}, []) ?? { tick: 0, text: 'Here we go!', kind: 'intro', importance: 3, actors: [] };
  }

  /** Pick a template, avoiding the most recently used one for this kind (or, with a desk, every joke that still needs a rest). */
  private make(tick: number, kind: string, importance: 1 | 2 | 3, slots: Record<string, string>, actors: number[], lines?: string[]): LiveLine | null {
    const list = lines ?? this.bundle.live[kind];
    if (!list || list.length === 0) return null;
    let idx = this.rng.int(list.length);
    // Banter is quoted: the joke is the quote, not the "{a} to {b}" around it.
    const jokes = slots.line ? list.map(() => slots.line!) : list;
    if (this.desk && kind !== 'meanwhile') {
      idx = this.desk.pick(jokes, idx, this.deskAt + tick);
      if (idx < 0) return null;
    } else if (list.length > 1 && this.used.get(kind) === idx) idx = (idx + 1) % list.length;
    this.used.set(kind, idx);
    const arena = this.nm(this.input.arenaId);
    const text = list[idx]!.replace(/\{(\w+)\}/g, (_, k: string) => slots[k] ?? (k === 'arena' ? arena.replace(/^\w/, (c) => c.toUpperCase()) : k))
      // "a office chair" → "an office chair"
      .replace(/\b([Aa]) ([aeiouAEIOU])/g, '$1n $2')
      // "the referee ..." at the start of a line.
      .replace(/^[a-z]/, (c) => c.toUpperCase());
    return { tick, text, kind, importance, actors, joke: jokes[idx]! };
  }

  /**
   * Feed newly produced events (in order). `all` is the full event log (for cause lookups).
   * With `silent`, only internal state is updated (used when seeking).
   */
  consume(events: BattleEvent[], all: BattleEvent[], silent = false, locate?: (entityId: number) => number | null): LiveLine[] {
    const out: LiveLine[] = [];
    const stations = this.bundle.arenas.find((a) => a.id === this.input.arenaId)?.stations ?? [];
    for (const e of events) {
      const cand = this.candidate(e, all);
      if (!cand || silent) continue;
      const gap = e.t - this.lastTick;
      if (this.desk) {
        // A floor's page rings its own bells, so the result isn't called here.
        if (e.type === 'battleEnd' || !this.desk.hasRoom(cand.importance, this.deskAt + e.t)) continue;
        if (cand.importance < 3 && cand.kind === this.lastKind) continue;
        this.desk.ran(cand.joke ?? cand.text, this.deskAt + e.t);
      } else {
        if (cand.importance < 3 && gap < MIN_GAP[cand.importance]) continue;
        if (cand.importance === 1 && cand.kind === this.lastKind) continue;
        if (gap === 0 && this.sameTick >= 2) continue;
      }
      this.sameTick = gap === 0 ? this.sameTick + 1 : 0;
      this.lastTick = e.t;
      this.lastKind = cand.kind;
      // "Meanwhile, at the Frozen Aisle: ..." when the action jumps between fight locations.
      const place = locate && cand.actors.length && cand.importance >= 2 ? locate(cand.actors[cand.actors.length - 1]!) : null;
      if (place !== null && place !== this.lastPlace && stations[place]) {
        if (this.lastPlace !== -1) {
          const pre = this.make(e.t, 'meanwhile', cand.importance, { place: stations[place]!.name }, []);
          if (pre) cand.text = pre.text + cand.text;
        }
        this.lastPlace = place;
      }
      out.push(cand);
    }
    return out;
  }

  private candidate(e: BattleEvent, all: BattleEvent[]): LiveLine | null {
    const A = this.label(e.a);
    const B = this.label(e.b);
    const ai = this.who(e.a);
    const bi = this.who(e.b);
    const base = { a: A, b: B, aJob: ai?.job ?? 'worker', bJob: bi?.job ?? 'worker' };
    const cause = e.cause >= 0 ? all[e.cause] : undefined;
    switch (e.type) {
      case 'spawn': {
        // Gatecrashers (07) are a side of their own after the real teams, and go by their job title.
        const crasher = e.v >= this.input.teams.length;
        const snap = (crasher ? this.input.crashers?.characters : this.input.teams[e.v]?.characters)?.find((c) => c.id === e.s);
        // Market floors (08) call each contender by its ticker: "Down goes BTC!".
        const ticker = this.input.endless ? this.input.teams[e.v]?.playerName : undefined;
        if (snap) this.info.set(e.a, { name: ticker ?? snap.name, job: this.nm(snap.persona ?? snap.careers[snap.careers.length - 1]!), careers: snap.careers, team: e.v, kind: 'char', def: snap.careers[0]! });
        else this.info.set(e.a, { name: 'The Referee', job: 'referee', careers: [], team: -1, kind: 'npc', def: e.s });
        return null;
      }
      case 'crash': {
        const set = this.bundle.crashers.find((c) => c.id === e.s);
        return set ? this.make(e.t, 'crash', 3, base, [e.a], set.entrance) : null;
      }
      case 'crashLeave': {
        // Institutions leave of their own accord (09 §7.2), with a parting line.
        const set = this.bundle.crashers.find((c) => c.id === e.s);
        return set?.exits?.length ? this.make(e.t, 'crash_leave', 3, base, [e.a], set.exits.map((x) => `{a}: "${x}"`)) : null;
      }
      case 'propSpawned':
        this.info.set(e.b, { name: e.s, job: '', careers: [], team: -1, kind: 'prop', def: e.s });
        return null;
      case 'summon': {
        this.info.set(e.b, { name: this.nm(e.s), job: this.nm(e.s), careers: [], team: ai?.team ?? -1, kind: 'summon', def: e.s });
        // One line per summoning (the first critter of a batch), specific to the critter if we have lines for it.
        if (all[e.i - 1]?.type === 'summon' && all[e.i - 1]?.a === e.a) return null;
        const key = `summon_${e.s.replace('summon.', '')}`;
        return this.make(e.t, this.bundle.live[key] ? key : 'summon', 2, { ...base, critter: this.nm(e.s) }, [e.a]);
      }
      case 'summonGone':
        if (!ai || e.v !== 1) return null;
        return this.make(e.t, 'summon_beaten', 1, { ...base, critter: this.nm(ai.def) }, [e.b]);
      case 'hit':
      case 'crit': {
        if (!bi) return null;
        if (bi.kind === 'summon') return null;
        if (ai?.kind === 'summon') return this.make(e.t, 'summon_nip', 1, { ...base, critter: this.nm(ai.def) }, [e.b]);
        if (ai?.kind === 'prop' && ai.def === 'prop.floor-scrubber') return this.make(e.t, 'mover_scrubber', 3, base, [e.b]);
        if (ai?.kind === 'prop' && ai.def === 'prop.robot-vacuum') return this.make(e.t, 'mover_vacuum', 2, base, [e.b]);
        if (ai?.kind === 'prop' && this.bundle.live[`mover_${ai.def.replace('prop.', '')}`]) return this.make(e.t, `mover_${ai.def.replace('prop.', '')}`, 3, base, [e.b]);
        if (e.s === 'body') return this.make(e.t, 'body_hit', 3, base, [e.b]);
        if (bi.kind === 'npc') return this.make(e.t, 'referee_hit', 2, base, [e.a, e.b]);
        if (cause?.type === 'throw') return this.make(e.t, 'throw_hit', 2, { ...base, a: this.label(cause.a), prop: this.nm(cause.s) }, [cause.a, e.b]);
        if (cause?.type === 'ride') return this.make(e.t, 'ride_hit', 3, { ...base, prop: this.nm(cause.s) }, [e.a, e.b]);
        if (e.type === 'crit') return this.make(e.t, 'crit', 2, base, [e.a, e.b]);
        return e.v >= 14 && ai?.kind === 'char' ? this.make(e.t, 'hit', 1, base, [e.a, e.b]) : null;
      }
      case 'abilityCast': {
        // Summoning moves get their line when the critters arrive (the 'summon' event).
        if (this.bundle.abilities.find((x) => x.id === e.s)?.effects?.some((x) => x.type === 'summon')) return null;
        const specific = `ab_${e.s.replace('ability.', '')}`;
        const slots = { ...base, ability: this.bundle.locale[`${e.s}.name`] ?? e.s };
        // Ability-specific jokes most of the time; generic lines keep some variety.
        if (this.bundle.live[specific] && this.rng.chance(7500)) return this.make(e.t, specific, 2, slots, [e.a, e.b]);
        return this.make(e.t, e.a === e.b ? 'ability_self' : 'ability', 2, slots, [e.a, e.b]);
      }
      case 'statusApplied': {
        if (bi?.kind === 'prop') return e.s === 'status.live' ? this.make(e.t, 'status_live', 2, base, [e.b]) : e.s === 'status.burning' ? this.make(e.t, 'rule_fire', 1, base, [e.b]) : null;
        if (bi?.kind !== 'char') return null;
        const has = (c: string): boolean => bi.careers.includes(`career.${c}`);
        if (e.s === 'status.burning' && (has('firefighter') || has('chef'))) return this.make(e.t, 'irony_fire', 3, base, [e.b]);
        if (e.s === 'status.electrified' && has('electrician')) return this.make(e.t, 'irony_shock', 3, base, [e.b]);
        if ((e.s === 'status.slipping' || e.s === 'status.knocked-down') && (has('janitor') || has('plumber')) && cause?.type === 'ruleFired') return this.make(e.t, 'irony_slip', 3, base, [e.b]);
        if (e.s === 'status.wet' && has('lifeguard')) return this.make(e.t, 'irony_wet', 1, base, [e.b]);
        return this.make(e.t, `status_${e.s.replace('status.', '')}`, BIG_STATUS.has(e.s) ? 2 : 1, base, [e.b]);
      }
      case 'throw':
        return this.make(e.t, 'throw', 1, { ...base, prop: this.nm(e.s) }, [e.a, e.b]);
      case 'miss':
        return null;
      case 'pickUp':
        if (e.v === 2) return this.make(e.t, 'heavy_pickup', 3, { ...base, item: this.nm(e.s) }, [e.a]);
        if (e.v === 1) return this.make(e.t, 'weapon_back', 1, { ...base, item: this.nm(e.s) }, [e.a]);
        return this.make(e.t, 'pickup', 1, { ...base, prop: this.nm(e.s) }, [e.a]);
      case 'push':
        return this.make(e.t, 'push', 1, { ...base, prop: this.nm(e.s) }, [e.a]);
      case 'ride':
        return this.make(e.t, 'ride', 2, { ...base, prop: this.nm(e.s) }, [e.a]);
      case 'use': {
        if (ai?.kind === 'prop' && ai.def === 'prop.robot-vacuum') return this.make(e.t, 'vacuum_eats', 2, { ...base, prop: this.nm(e.s) }, [e.a]);
        if (ai?.kind === 'prop' && ai.def === 'prop.floor-scrubber') return this.make(e.t, 'scrubber_eats', 2, { ...base, prop: this.nm(e.s) }, [e.a]);
        if (ai?.kind === 'prop' && this.bundle.live[`${ai.def.replace('prop.', '')}_eats`]) return this.make(e.t, `${ai.def.replace('prop.', '')}_eats`, 2, { ...base, prop: this.nm(e.s) }, [e.a]);
        const def = this.bundle.props.find((p) => p.id === e.s);
        const kind = def?.tags.includes('drink') ? 'use_coffee' : def?.tags.includes('food') ? 'use_food' : 'use_machine';
        return this.make(e.t, kind, 1, { ...base, prop: this.nm(e.s) }, [e.a]);
      }
      case 'propBroken': {
        const def = this.bundle.props.find((p) => p.id === e.s);
        if (def?.area) return null;
        return this.make(e.t, 'prop_broken', 1, { ...base, prop: this.nm(e.s) }, [e.b]);
      }
      case 'explosion':
        return this.make(e.t, 'explosion', 3, { ...base, prop: this.nm(e.s) }, [e.b]);
      case 'downed':
        if (!this.firstBlood && ai?.kind === 'char') {
          this.firstBlood = true;
          return this.make(e.t, 'first_blood', 3, base, [e.a, e.b]);
        }
        return this.make(e.t, 'downed', 2, base, [e.a, e.b]);
      case 'ko':
        if (!bi || bi.kind !== 'char') return null;
        // Gatecrashers: shown the door, or claiming a scalp.
        if (bi.team >= this.input.teams.length && ai?.kind === 'char' && ai.team !== bi.team) return this.make(e.t, 'crash_out', 3, base, [e.a, e.b]);
        if (ai?.kind === 'char' && ai.team >= this.input.teams.length && bi.team !== ai.team) return this.make(e.t, 'crash_ko', 3, base, [e.a, e.b]);
        if (ai?.kind === 'char' && ai.team === bi.team && e.a !== e.b) return this.make(e.t, 'ko_friendly', 3, base, [e.a, e.b]);
        // Bled out on the floor (the downed timer ran out) rather than finished by a hit.
        if (!['hit', 'crit'].includes(all[e.cause]?.type ?? '') || all[e.cause]!.t !== e.t) return this.make(e.t, 'ko_bleed', 2, base, [e.b]);
        if (ai?.kind !== 'char') return this.make(e.t, 'ko_env', 3, base, [e.b]);
        return this.make(e.t, 'ko', 3, base, [e.a, e.b]);
      case 'revived':
        return this.make(e.t, 'revived', 2, base, [e.a, e.b]);
      case 'panic':
        if (e.s.startsWith('fear:')) {
          const key = `fear_${e.s.slice(5)}`;
          return this.make(e.t, this.bundle.live[key] && this.rng.chance(6000) ? key : 'fear_panic', 2, { ...base, critter: this.nm(bi?.def ?? 'summon.critter') }, [e.a]);
        }
        return this.make(e.t, 'panic', 2, base, [e.a]);
      case 'taunt':
        if (ai?.kind === 'summon') return null;
        return e.b < 0 ? this.make(e.t, 'taunt', 1, base, [e.a]) : this.make(e.t, 'taunted', 1, base, [e.a, e.b]);
      case 'foul':
        return this.make(e.t, 'foul', 1, base, [e.b]);
      case 'card':
        return this.make(e.t, 'card', 3, base, [e.b]);
      case 'refereeDown':
        return this.make(e.t, 'referee_down', 3, base, [e.a]);
      case 'hazardWarn':
        return this.make(e.t, 'hazard_warn', 3, { ...base, hazard: e.s.replace(/^hazard\./, '').replace(/-/g, ' ') }, []);
      case 'wallBroken': {
        const obstacle = this.obstacleName(e.b);
        return ai?.kind === 'char' ? this.make(e.t, 'wall_broken_by', 3, { ...base, obstacle }, [e.a]) : this.make(e.t, 'wall_broken', 3, { ...base, obstacle }, []);
      }
      case 'rivalry':
        return this.make(e.t, 'rivalry', 3, base, [e.a, e.b]);
      case 'revenge':
        return this.make(e.t, 'revenge', 3, base, [e.a, e.b]);
      case 'disarm':
        return this.make(e.t, 'disarm', 2, { ...base, item: this.nm(e.s) }, [e.a, e.b]);
      case 'choke':
        return this.make(e.t, 'choke', 2, base, [e.a, e.b]);
      case 'consume':
        return this.make(e.t, e.v === 0 ? 'consume_start' : 'consume', e.v === 0 ? 1 : 2, { ...base, item: this.nm(e.s) }, [e.a]);
      case 'parry':
        return this.make(e.t, 'parry', 2, base, [e.a, e.b]);
      case 'evade':
        return this.make(e.t, e.s === 'back' ? 'evade_back' : 'evade', 1, base, [e.a, e.b]);
      case 'dash':
        return this.make(e.t, e.s === 'retreat' ? 'dash_retreat' : 'dash', 1, base, [e.a]);
      case 'grab':
        return this.make(e.t, `grab_${e.s}`, e.s === 'away' ? 2 : 3, base, [e.a, e.b]);
      case 'landed':
        return e.v >= 14 ? this.make(e.t, 'landed_big', 2, base, [e.b]) : null;
      case 'banter': {
        const sy = this.bundle.synergies.find((x) => x.id === e.s);
        const line = sy?.lines[e.v] ?? '';
        return line ? this.make(e.t, 'banter', 3, { ...base, line }, [e.a, e.b]) : null;
      }
      case 'hazardStart': {
        const k = `hazard_start_${e.s.replace(/^hazard\./, '')}`;
        return this.bundle.live[k] ? this.make(e.t, k, 3, base, []) : null;
      }
      case 'suddenDeath':
        return this.make(e.t, 'sudden_death', 3, base, []);
      case 'heal':
        if (ai?.kind === 'char' && bi?.kind === 'char' && ai.team !== bi.team && e.v >= 5) return this.make(e.t, 'heal_enemy', 3, base, [e.a, e.b]);
        return e.v >= 15 ? this.make(e.t, 'heal', 1, base, [e.a, e.b]) : null;
      case 'drop':
        return this.make(e.t, 'drop', 1, { ...base, prop: this.nm(e.s) }, [e.a]);
      case 'ruleFired': {
        const tag = this.bundle.rules.find((r) => r.id === e.s)?.commentaryTag;
        return tag ? this.make(e.t, `rule_${tag}`, 1, base, [e.a, e.b]) : null;
      }
      case 'battleEnd':
        return e.v >= 0 ? this.make(e.t, 'end_win', 3, { ...base, team: this.input.teams[e.v]?.playerName ?? 'the winners' }, []) : this.make(e.t, 'end_draw', 3, base, []);
      default:
        return null;
    }
  }
}
