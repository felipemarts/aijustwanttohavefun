/**
 * The star card's bars on the broadcast's clock. Director mode polls `GET /api/public/agents/:name/vitals` for its
 * star in real time while the screen plays up to 30 s behind, so every sample is kept with the server time it
 * describes (`now` of the answer, exact even when a cache served it) and the card shows the newest one that is not
 * after the display clock: it never tells the viewer what they have yet to see. A monster's blow (`monster_hit`,
 * which reaches the store on the delayed clock already) moves the HP bar between two samples. Pure apart from its
 * bounded maps, so the picking is tested without a renderer or a network.
 */
import type { SpectatorEvent } from '@ajwf/shared';
import { isNum, isObj, isStr } from './parse';

export const VITALS = {
  /** How often the star's vitals are fetched while the director is on and the tab is visible. */
  pollMs: 3000,
  /** Samples and blows kept per agent, back from the newest: more than the broadcast delay, so a star cut back to
   *  within a few minutes shows their bars at once. */
  keepMs: 3 * 60_000,
  /** Hard caps on what is kept. */
  maxPerAgent: 120,
  maxAgents: 24,
};

/** [current, max]. */
export type Pool = [number, number];

/** One answer of the vitals route, validated. `at` is the server time it describes. */
export type VitalsSample = {
  at: number;
  name: string;
  lvl: number;
  hp: Pool;
  mp: Pool;
  ap: Pool;
  xp: Pool;
  fallen: boolean;
};

/** What the card shows at one display time; a pool is null when nothing on the delayed clock tells it yet. */
export type ShownVitals = {
  hp: Pool | null;
  mp: Pool | null;
  ap: Pool | null;
  xp: Pool | null;
  lvl: number | null;
};

/** HP left after a monster's blow, from a `monster_hit` event (server time `at`). */
type HpMark = { at: number; hp: Pool };

/** A plausible pool: finite, current within [0, max], max positive and not absurd. */
function pool(v: unknown): Pool | null {
  if (!Array.isArray(v) || v.length !== 2 || !isNum(v[0]) || !isNum(v[1])) return null;
  const [cur, max] = v as [number, number];
  if (max <= 0 || max > 1e9 || cur < 0) return null;
  return [Math.min(cur, max), max];
}

/** The body of `GET /api/public/agents/:name/vitals` (`AgentVitals`); null when anything required is missing or out of range. */
export function parseVitals(v: unknown): VitalsSample | null {
  if (!isObj(v) || !isNum(v.now) || !isStr(v.name) || !v.name || v.name.length > 64 || !isNum(v.lvl))
    return null;
  const hp = pool(v.hp);
  const mp = pool(v.mp);
  const ap = pool(v.ap);
  const xp = pool(v.xp);
  if (!hp || !mp || !ap || !xp) return null;
  return { at: v.now, name: v.name, lvl: v.lvl, hp, mp, ap, xp, fallen: v.fallen === true };
}

/** HP left after a monster's blow, when the event is one about `name`; null otherwise. */
export function hpFromHit(ev: SpectatorEvent, name: string): HpMark | null {
  if (ev.type !== 'monster_hit' || ev.actor !== name || !ev.ts) return null;
  const hp = pool([ev.p?.hp, ev.p?.max]);
  return hp ? { at: ev.ts, hp } : null;
}

/** The newest entry whose `at` is not after `D` (entries ordered by `at`); null when all are later or none exist. */
export function latestAt<T extends { at: number }>(list: readonly T[], D: number): T | null {
  for (let i = list.length - 1; i >= 0; i--) if (list[i]!.at <= D) return list[i]!;
  return null;
}

/** Inserts by `at` (an entry with the same `at` replaces the old one) and drops what is too old or too many. */
function insert<T extends { at: number }>(list: T[], x: T): void {
  let i = list.length;
  while (i > 0 && list[i - 1]!.at > x.at) i--;
  if (i > 0 && list[i - 1]!.at === x.at) list[i - 1] = x;
  else list.splice(i, 0, x);
  const newest = list[list.length - 1]!.at;
  let cut = 0;
  while (
    cut < list.length - 1 &&
    (list[cut]!.at < newest - VITALS.keepMs || list.length - cut > VITALS.maxPerAgent)
  )
    cut++;
  if (cut) list.splice(0, cut);
}

/** Samples and blows by agent name, least recently touched first (the oldest agent goes when over the cap). */
export class VitalsTrack {
  private by = new Map<string, { samples: VitalsSample[]; hits: HpMark[] }>();

  private entry(name: string) {
    let e = this.by.get(name);
    if (e) this.by.delete(name);
    else e = { samples: [], hits: [] };
    this.by.set(name, e);
    while (this.by.size > VITALS.maxAgents) this.by.delete(this.by.keys().next().value!);
    return e;
  }

  add(s: VitalsSample): void {
    insert(this.entry(s.name).samples, s);
  }

  /** Records the HP a `monster_hit` event shows for `name`; true when it was one. */
  hit(ev: SpectatorEvent, name: string): boolean {
    const m = hpFromHit(ev, name);
    if (m) insert(this.entry(name).hits, m);
    return !!m;
  }

  /**
   * What the card shows for `name` at display time `D` (server time): the newest sample not after D, with its HP
   * replaced by a later blow (also not after D). With no sample yet, only the HP of a blow; null with neither.
   */
  at(name: string, D: number): ShownVitals | null {
    const e = this.by.get(name);
    if (!e) return null;
    const s = latestAt(e.samples, D);
    const h = latestAt(e.hits, D);
    if (!s && !h) return null;
    const hp = h && (!s || h.at > s.at) ? h.hp : s!.fallen ? ([0, s!.hp[1]] as Pool) : s!.hp;
    return { hp, mp: s?.mp ?? null, ap: s?.ap ?? null, xp: s?.xp ?? null, lvl: s?.lvl ?? null };
  }
}

/** The track the star card uses (one per page). */
export const starVitals = new VitalsTrack();
