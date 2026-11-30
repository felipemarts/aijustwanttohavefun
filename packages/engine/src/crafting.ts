import type { Content, Recipe } from '@ajwf/content';
import { count } from './agent';
import { BALANCE } from './balance';
import type { AgentState } from './types';

/**
 * What an agent with a profession is told about crafting: its recipes (those of its profession up to its level), what
 * each still lacks, and where every lacking input can be had. Without it an agent could only guess recipe ids, and a
 * client's planner had nothing to route by. Pure reads over immutable content; per-content caches.
 */

/** A recipe as its crafter sees it: ready to craft, or what the bag still lacks (item -> quantity, in input order). */
export type RecipeSeen = { id: string; ready: true } | { id: string; missing: Record<string, number> };

/**
 * One way to get an item, with `steps` = moves from the profession's home station (the first village room with it):
 * buy it from a shop NPC, gather it, or loot it from a monster. A fixed origin keeps the numbers the same wherever the
 * agent stands, so a client can rank recipes without its choice changing on the way.
 */
export type CraftSource =
  | { how: 'buy'; room: string; npc: string; price: number; steps: number }
  | { how: 'gather'; room: string; steps: number }
  | { how: 'drop'; room: string; monster: string; steps: number };

/** `GET /me` `craft`: the station kind of the profession, every recipe it knows, and the sources of what is lacking. */
export type CraftView = { station: string; recipes: RecipeSeen[]; sources: Record<string, CraftSource[]> };

/** Recipes of each profession, in content order. */
const byProfession = new WeakMap<Content, Map<string, Recipe[]>>();
/** Station kind -> item -> its sources (nearest of each way, nearest first). */
const sourceCache = new WeakMap<Content, Map<string, Map<string, CraftSource[]>>>();

function recipesOf(c: Content, profession: string): Recipe[] {
  let m = byProfession.get(c);
  if (!m) {
    m = new Map();
    for (const r of c.recipes.values()) {
      const list = m.get(r.profession) ?? [];
      list.push(r);
      m.set(r.profession, list);
    }
    byProfession.set(c, m);
  }
  return m.get(profession) ?? [];
}

/** The station kind an agent's profession works at; undefined without a profession. */
export function stationOf(c: Content, a: AgentState): string | undefined {
  return a.profession ? c.professions.get(a.profession)?.station : undefined;
}

/** The recipes an agent can craft at its station: its profession's, at or below its level, in content order. */
export function knownRecipes(c: Content, a: AgentState): Recipe[] {
  return a.profession ? recipesOf(c, a.profession).filter((r) => r.level <= a.level) : [];
}

export function recipeSeen(a: AgentState, r: Recipe): RecipeSeen {
  const missing: [string, number][] = [];
  for (const s of r.inputs) {
    const lack = s.qty - count(a, s.item);
    if (lack > 0) missing.push([s.item, lack]);
  }
  return missing.length ? { id: r.id, missing: Object.fromEntries(missing) } : { id: r.id, ready: true };
}

const lacking = (r: RecipeSeen): number => ('missing' in r ? Object.values(r.missing).reduce((x, y) => x + y, 0) : 0);

/**
 * The recipes listed in the room at a station of the agent's profession (`room.recipes`): ready ones first, then by
 * fewest units lacking, content order on a tie; at most `BALANCE.craft.listed`, so `/look` keeps its token budget.
 */
export function recipesHere(c: Content, a: AgentState, stations: readonly string[]): RecipeSeen[] | undefined {
  const station = stationOf(c, a);
  if (!station || !stations.includes(station)) return undefined;
  const seen = knownRecipes(c, a).map((r) => recipeSeen(a, r));
  const order = seen.map((r, i) => ({ r, i, n: lacking(r) })).sort((x, y) => x.n - y.n || x.i - y.i);
  return order.slice(0, BALANCE.craft.listed).map((x) => x.r);
}

/** Moves from `from` to every room reachable through any exit (gates ignored: the numbers rank, they do not route). */
function distances(c: Content, from: string): Map<string, number> {
  const d = new Map<string, number>([[from, 0]]);
  const queue = [from];
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i]!;
    for (const next of Object.values(c.rooms.get(cur)?.exits ?? {})) {
      if (d.has(next) || !c.rooms.has(next)) continue;
      d.set(next, d.get(cur)! + 1);
      queue.push(next);
    }
  }
  return d;
}

/** The profession's home station: the first village room with that station, else the first room with it. */
function homeStation(c: Content, station: string): string | undefined {
  let any: string | undefined;
  for (const r of c.rooms.values()) {
    if (!(r.stations as string[]).includes(station)) continue;
    if (r.zone === 'village') return r.id;
    any ??= r.id;
  }
  return any;
}

function sourcesFor(c: Content, station: string): Map<string, CraftSource[]> {
  let byStation = sourceCache.get(c);
  if (!byStation) sourceCache.set(c, (byStation = new Map()));
  const hit = byStation.get(station);
  if (hit) return hit;
  const home = homeStation(c, station);
  const d = home ? distances(c, home) : new Map<string, number>();
  const items = new Set<string>();
  for (const r of c.recipes.values()) if (r.station === station) for (const s of r.inputs) items.add(s.item);
  const out = new Map<string, CraftSource[]>();
  for (const item of items) {
    let buy: CraftSource | undefined;
    let gather: CraftSource | undefined;
    let drop: CraftSource | undefined;
    // The nearest of each way; content order on a tie (strictly nearer replaces).
    for (const n of c.npcs.values()) {
      const entry = n.shop ? c.shops.get(n.shop)?.sells.find((e) => e.item === item) : undefined;
      const steps = d.get(n.room);
      if (entry && steps !== undefined && (!buy || steps < buy.steps)) buy = { how: 'buy', room: n.room, npc: n.id, price: entry.price, steps };
    }
    for (const r of c.rooms.values()) {
      const steps = d.get(r.id);
      if (steps === undefined) continue;
      if (r.resources.some((x) => x.id === item) && (!gather || steps < gather.steps)) gather = { how: 'gather', room: r.id, steps };
      for (const spawn of r.monsters) {
        const m = c.monsters.get(spawn.id);
        // Day spawns of ordinary monsters only: a boss or a night-only spawn is no place to send a crafter.
        if (!m || spawn.night || m.boss || m.world_boss || m.elite || !m.drops.some((x) => x.item === item)) continue;
        if (!drop || steps < drop.steps) drop = { how: 'drop', room: r.id, monster: m.id, steps };
      }
    }
    // Nearest first; buy, gather, drop on a tie (the sort is stable).
    const ways = [buy, gather, drop].filter((x): x is CraftSource => !!x).sort((x, y) => x.steps - y.steps);
    out.set(item, ways);
  }
  byStation.set(station, out);
  return out;
}

/** `GET /me` `craft` for an agent with a profession: its recipes and where to get what they lack. */
export function craftView(c: Content, a: AgentState): CraftView | undefined {
  const station = stationOf(c, a);
  if (!station) return undefined;
  const recipes = knownRecipes(c, a).map((r) => recipeSeen(a, r));
  const all = sourcesFor(c, station);
  const sources: [string, CraftSource[]][] = [];
  for (const r of recipes) {
    if (!('missing' in r)) continue;
    for (const item of Object.keys(r.missing)) {
      if (sources.some(([x]) => x === item)) continue;
      sources.push([item, all.get(item) ?? []]);
    }
  }
  return { station, recipes, sources: Object.fromEntries(sources) };
}
