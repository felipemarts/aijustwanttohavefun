/**
 * Playkit v2, the planner (README 10; Go: `internal/playkit/planner.go`): code decides survival, navigation and what
 * is on the menu; the model chooses among a short menu and supplies personality and speech. Also the memory upkeep
 * after a turn (`track`), the stuck reason, and the speech refusals.
 */
import { arr, clone, formatNumber, get, has, isObj, isTrue, members, num, obj, quote, text, write, type JObj, type JV } from './jv.ts';
import type { Kit } from './kit.ts';
import { away, str, strList } from './read.ts';
import { findOne, signature, source, type Menu, type MenuAction } from './schema.ts';
import { joinList, lower, plain, quoted, trimSpace, words } from './text.ts';
import type { Daily, Decision, MapRoom, Memory, MindGoal, Offers, Pending, TurnInput, Update, World, WorldMap } from './types.ts';
import { activeQuests, levelOf, trackMind } from './mind.ts';

const roomOf = (obsv: JV): JV | undefined => get(obsv, 'room');

/** Exit pairs of a room object, in the order listed. */
const exitPairs = (room: JV | undefined): [string, string][] => members(get(room, 'exits')).map(([k, v]) => [k, text(v)]);

function inRoom(obsv: JV, list: string, id: string): boolean {
  return arr(get(roomOf(obsv), list)).some((x) => str(x, 'id') === id);
}

// ── The map: graph, safety, routes (README 10.5) ───────────────────────────────────────────────────────────────────

type Step = { room: string; dirs: string[] };

class Nav {
  readonly here: string;
  readonly lvl: number;
  readonly order: string[];
  readonly map: WorldMap | null;
  private readonly kit: Kit;
  private readonly obs: JV;
  private readonly w: World;
  private readonly mem: Memory;

  constructor(kit: Kit, obsv: JV, mem: Memory, map: WorldMap | null) {
    this.kit = kit;
    this.obs = obsv;
    this.mem = mem;
    this.w = mem.world;
    this.map = map;
    this.lvl = Math.trunc(num(get(get(obsv, 'you'), 'lvl')));
    this.here = str(roomOf(obsv), 'id');
    this.order = map ? map.order : [];
  }

  /**
   * The current observation's exits for the current room, else what the character saw there, else the public map;
   * without the exits refused at a gate (memory.blocked).
   */
  exits(room: string): [string, string][] {
    const all = room === this.here ? exitPairs(roomOf(this.obs)) : (this.w.rooms.get(room) ?? this.map?.rooms.get(room)?.exits ?? []);
    return all.filter(([dir]) => !this.blocked(room, dir));
  }

  /** The game refused this exit recently (a gate; memory.blocked). */
  blocked(room: string, dir: string): boolean {
    return this.mem.blocked.some((b) => b.room === room && b.dir === dir);
  }

  /** Known monsters more than monsterLevelGap above the character, or a death there at its current level or above. */
  unsafe(room: string): boolean {
    const d = this.w.danger.get(room);
    if (d !== undefined && d > this.lvl + this.kit.lim('monsterLevelGap')) return true;
    return this.mem.deaths.some((x) => x.room === room && x.level >= this.lvl);
  }

  visits(room: string): number {
    return this.mem.visits.filter((v) => v === room).length;
  }

  /** The nearest known room with monsters (danger above 0) that is not unsafe; route length, then id, breaks ties. */
  nearestHunt(): string {
    let best = '';
    let bestLen = -1;
    for (const [id, d] of this.w.danger) {
      if (d <= 0 || this.unsafe(id)) continue;
      if (id === this.here) return id;
      const dirs = this.route(id);
      if (dirs && (bestLen < 0 || dirs.length < bestLen || (dirs.length === bestLen && id < best))) {
        best = id;
        bestLen = dirs.length;
      }
    }
    return best;
  }

  /**
   * The shortest way from here to `to` through rooms that are not unsafe (the destination included), breadth-first,
   * exits in their listed order; with avoidBusy, rooms visited visitMax times in the window are not entered either.
   * null when there is none or when already there.
   */
  route(to: string, avoidBusy = false): string[] | null {
    if (to === this.here || to === '' || this.unsafe(to)) return null;
    const seen = new Set([this.here]);
    const queue: Step[] = [{ room: this.here, dirs: [] }];
    while (queue.length) {
      const cur = queue.shift()!;
      for (const [dir, room] of this.exits(cur.room)) {
        if (seen.has(room) || this.unsafe(room) || (avoidBusy && room !== to && this.visits(room) >= this.kit.config.planner.visitMax)) continue;
        const dirs = [...cur.dirs, dir];
        if (room === to) return dirs;
        seen.add(room);
        queue.push({ room, dirs });
      }
    }
    return null;
  }

  /** The way to the nearest room never visited (not in world.rooms), avoiding unsafe and busy rooms. */
  frontier(): { dirs: string[]; room: string } | null {
    const seen = new Set([this.here]);
    const queue: Step[] = [{ room: this.here, dirs: [] }];
    while (queue.length) {
      const cur = queue.shift()!;
      for (const [dir, room] of this.exits(cur.room)) {
        if (seen.has(room) || this.unsafe(room) || this.visits(room) >= this.kit.config.planner.visitMax) continue;
        const dirs = [...cur.dirs, dir];
        if (!this.w.rooms.has(room)) return { dirs, room };
        seen.add(room);
        queue.push({ room, dirs });
      }
    }
    return null;
  }

  /**
   * The room a text names: among the map's rooms (map order), those whose id words all appear in the text, or whose
   * remembered name (world.names, in the character's language) does: all its words, or the whole name as a substring
   * of at least 4 characters (for languages written without spaces). The match with the most words wins, the first on
   * a tie (the current room included). "" when none.
   */
  placeIn(t: string): string {
    const have = new Set(words(t));
    const all = (parts: string[]): number => (parts.every((p) => have.has(p)) ? parts.length : 0);
    const low = lower(t);
    let best = '';
    let score = 0;
    for (const id of this.order) {
      let sc = all(words(id));
      const name = this.w.names.get(id);
      if (name !== undefined) {
        const nw = words(name);
        let ns = all(nw);
        if (ns === 0 && [...name].length >= 4 && low.includes(lower(name))) ns = nw.length;
        if (ns > sc) sc = ns;
      }
      if (sc > score) {
        best = id;
        score = sc;
      }
    }
    return best;
  }
}

/** `way(dirs)`: "" for one step, else ` (way: <list>)`. */
function way(dirs: string[]): string {
  return dirs.length <= 1 ? '' : ` (way: ${joinList(dirs)})`;
}

/** HP as a fraction of the maximum; 1 when unknown. */
function hpFrac(obsv: JV): number {
  const hp = arr(get(get(obsv, 'you'), 'hp'));
  if (hp.length !== 2 || num(hp[1]) <= 0) return 1;
  return num(hp[0]) / num(hp[1]);
}

// ── The plan (README 10.2) ─────────────────────────────────────────────────────────────────────────────────────────

/** The planner's result: the mode, the curated menu, the next-step text, and `end` (a reason to end the session). */
export type Plan = { mode: string; menu: MenuAction[]; next: string; end: string; lost: boolean };

/** Params to fix: each listed param gets an enum of these values. */
type FixSet = [string, string[]][];

/** A concrete option (or none) and its next-step text. */
type Next = { option: MenuAction | null; text: string };

/** One input a recipe lacks and the way chosen to get it (a member of GET /me craft.sources). */
type CraftInput = { item: string; qty: number; way: JV };

class Planner {
  readonly opts: MenuAction[] = [];
  limit: number;
  lost = false;
  /** next() found no quest step. */
  idle = false;
  readonly nav: Nav;
  private readonly kit: Kit;
  private readonly base: Menu;
  private readonly obs: JV;
  private readonly me: JV;
  private readonly input: TurnInput;

  constructor(kit: Kit, base: Menu, input: TurnInput) {
    this.kit = kit;
    this.base = base;
    this.input = input;
    this.obs = input.observation;
    this.me = input.me;
    this.nav = new Nav(kit, input.observation, input.memory, input.map);
    this.limit = kit.config.planner.menuSize;
  }

  /**
   * An option from a base action: each param in `set` gets an enum of the given values, intersected with the base
   * enum when there is one (the planner never widens the menu). null when the action is not on the base menu, a param
   * is missing, or an intersection is empty.
   */
  fix(action: string, set: FixSet, label: string): MenuAction | null {
    const base = findOne(this.base, action);
    if (!base) return null;
    let params = clone(base.params);
    if (has(params, 'anyOf')) {
      // cast with PvP off: the form whose skill enum holds the first wanted skill.
      let chosen: JV | undefined;
      for (const form of arr(get(params, 'anyOf'))) {
        const en = arr(get(get(get(form, 'properties'), 'skill'), 'enum'));
        for (const [name, vals] of set) {
          if (name !== 'skill') continue;
          for (const v of vals) for (const e of en) if (text(e) === v && chosen === undefined) chosen = form;
        }
      }
      if (chosen === undefined) return null;
      params = clone(chosen);
    }
    const props = get(params, 'properties');
    for (const [name, wanted] of set) {
      if (!has(props, name)) return null;
      let vals = wanted;
      const node = get(props, name);
      if (has(node, 'enum')) {
        const en = arr(get(node, 'enum'));
        const kept: string[] = [];
        for (const v of vals) for (const e of en) if (text(e) === v && !kept.includes(v)) kept.push(v);
        vals = kept;
      }
      if (vals.length === 0) return null;
      (props as JObj).set(name, obj(['type', 'string'], ['enum', [...vals]]));
    }
    // As the Go core writes it back (an absent `properties` becomes null; no schema action lacks one).
    if (isObj(params)) params.set('properties', props ?? null);
    return { name: action, ap: base.ap, params, signatures: [signature(action, params)], label };
  }

  /** Adds an option unless the menu is full or the same action with the same params is already there. */
  add(o: MenuAction | null | undefined): boolean {
    o = o ? this.unblocked(o) : null;
    if (!o || this.opts.length >= this.limit) return false;
    const w = write(o.params);
    if (this.opts.some((x) => x.name === o.name && write(x.params) === w)) return false;
    this.opts.push(o);
    return true;
  }

  has(action: string): boolean {
    return this.opts.some((o) => o.name === action);
  }

  /** The inventory ids (qty > 0) among `want`, in `want` order. */
  bag(want: string[]): string[] {
    const inv = get(this.me, 'inventory');
    return want.filter((w) => has(inv, w) && num(get(inv, w)) > 0);
  }

  /** Skills known, unlocked and affordable, of one kind; with `only`, among those ids. */
  skills(supportive: boolean, only: string[] | null): string[] {
    const mp = get(get(this.obs, 'you'), 'mp');
    const out: string[] = [];
    for (const s of arr(get(this.me, 'skills'))) {
      if (isTrue(get(s, 'locked'))) continue;
      if (Array.isArray(mp) && mp.length === 2 && num(get(s, 'mp')) > num(mp[0])) continue;
      const id = str(s, 'id');
      const sup = this.kit.config.supportiveSkillTargets.includes(str(s, 'target'));
      if (sup !== supportive || (only !== null && !only.includes(id))) continue;
      out.push(id);
    }
    return out;
  }

  moveTo(dirs: string[] | null, label: string): MenuAction | null {
    if (!dirs || dirs.length === 0) return null;
    return this.fix('move', [['dir', [dirs[0]!]]], label);
  }

  /** An option and text to go to a room by the safest shortest way. */
  goTowards(room: string, why: string): Next {
    const dirs = this.nav.route(room);
    if (!dirs) return { option: null, text: '' };
    return { option: this.moveTo(dirs, 'next step'), text: `go to ${room}${way(dirs)}${why}` };
  }

  /** The step the quests need (README 10.5 `next`), as one concrete option (params fixed) and its text. */
  next(): Next {
    const obs = this.obs;
    const me = this.me;
    const n = this.nav;
    const told = (id: string) => this.input.memory.told.find((t) => t.quest === id)?.text ?? '';
    const explore = (why: string): Next => this.explore(why);
    const q = get(obs, 'quest');
    if (isObj(q)) {
      const room = str(q, 'room');
      const id = str(q, 'id');
      const giver = str(q, 'giver');
      switch (str(q, 'state')) {
        case 'offer':
          if (room === n.here) return { option: this.fix('quest_accept', [['quest', [id]]], `next step: accept ${id} from ${giver}`), text: `quest_accept ${id} (${giver} is here).` };
          return this.goTowards(room, `, then talk to ${giver} and quest_accept ${id}.`);
        case 'ready':
          if (room === n.here) return { option: this.fix('quest_turn_in', [['quest', [id]]], `next step: hand in ${id} to ${giver}`), text: `quest_turn_in ${id} (${giver} is here).` };
          return this.goTowards(room, `, then quest_turn_in ${id} to ${giver}.`);
      }
    }
    if (!isObj(me)) return { option: null, text: '' };
    const qs = arr(get(me, 'quests'));
    for (const qq of qs) {
      if (!isTrue(get(qq, 'ready'))) continue;
      const id = str(qq, 'id');
      const giver = str(qq, 'giver');
      if (inRoom(obs, 'npcs', giver)) return { option: this.fix('quest_turn_in', [['quest', [id]]], `next step: hand in ${id} to ${giver}`), text: `quest_turn_in ${id} (${giver} is here).` };
      const r = this.input.memory.world.npcs.get(giver);
      if (r !== undefined) return this.goTowards(r, `, then quest_turn_in ${id} to ${giver}.`);
      return { option: null, text: `quest_turn_in ${id} to ${giver}.` };
    }
    for (const qq of qs) {
      const id = str(qq, 'id');
      for (const s of arr(get(qq, 'steps'))) {
        const have = num(get(s, 'have'));
        const need = num(get(s, 'need'));
        if (have >= need) continue;
        const doo = str(s, 'do');
        const target = str(s, 'target');
        const tag = ` (quest ${id}, ${formatNumber(have)}/${formatNumber(need)}).`;
        const elsewhere = (known: string, then: string): Next => {
          if (known === '') known = n.placeIn(told(id));
          if (known !== '' && known !== n.here) {
            const g = this.goTowards(known, `, then ${then}${tag}`);
            if (g.option) return g;
          }
          if (known === n.here && doo !== 'talk') return this.stay(target, tag);
          return explore(`find ${target} for quest ${id}`);
        };
        switch (doo) {
          case 'visit': {
            if (target === n.here) continue;
            const g = this.goTowards(target, tag);
            if (g.option) return g;
            this.lost = true;
            return { option: null, text: `go to ${target}${tag}` };
          }
          case 'talk':
            if (inRoom(obs, 'npcs', target)) return { option: this.fix('talk', [['npc', [target]]], `next step: talk to ${target}`), text: `talk to ${target}${tag}` };
            return elsewhere(this.input.memory.world.npcs.get(target) ?? '', `talk to ${target}`);
          case 'kill':
            if (inRoom(obs, 'monsters', target)) {
              const o = this.fix('attack', [['target', [target]]], `next step: fight ${target}`);
              if (o) return { option: o, text: `attack ${target}${tag}` };
              return { option: null, text: `${target} is too strong for you here; grow stronger first.` };
            }
            return elsewhere(this.input.memory.world.monsters.get(target) ?? '', `attack ${target}`);
          case 'gather':
          case 'collect': {
            if (has(get(roomOf(obs), 'resources'), target)) {
              const o = this.fix('gather', [['resource', [target]]], `next step: gather ${target}`);
              if (o) return { option: o, text: `gather ${target}${tag}` };
            }
            if (has(get(roomOf(obs), 'items'), target)) {
              const o = this.fix('take', [['item', [target]]], `next step: take ${target}`);
              if (o) return { option: o, text: `take ${target}${tag}` };
            }
            return elsewhere('', `gather ${target}`);
          }
          case 'equip':
            return { option: this.fix('equip', [['item', [target]]], `next step: equip ${target}`), text: `equip ${target}${tag}` };
          case 'shop_buy': {
            const shops = source(this.kit, 'shops', obs, me) ?? [];
            if (shops.length > 0) {
              return {
                option: this.fix(
                  'shop_buy',
                  [
                    ['npc', shops],
                    ['item', [target]],
                  ],
                  `next step: buy ${target}`,
                ),
                text: `shop_buy ${target}${tag}`,
              };
            }
            break;
          }
          case 'friend':
          case 'party':
          case 'trade': {
            const [action, param] = SOCIAL_STEP[doo]!;
            const others = this.others();
            if (others.length > 0) {
              const o = doo === 'trade' ? this.tokenTrade(others) : this.fix(action, [[param, others]], `next step: ${action} someone here`);
              if (o) return { option: o, text: `${action} with ${joinList(others)}${tag}` };
            }
            return this.meet(`${action} someone`, tag);
          }
          case 'board_post': {
            const flag = this.kit.config.planner.boardFlag;
            if (this.roomHas(flag)) {
              const o = this.fix('board_post', [], 'next step: post on the notice board');
              if (o) return { option: o, text: `board_post on the notice board here${tag}` };
            }
            const room = this.nearestFlag(flag);
            if (room !== '' && room !== n.here) {
              const g = this.goTowards(room, `, then board_post on its notice board${tag}`);
              if (g.option) return g;
            }
            break;
          }
          case 'level': {
            const fair = source(this.kit, 'fair_monsters', obs, me) ?? [];
            if (fair.length > 0) {
              const o = this.fix('attack', [['target', fair]], 'next step: fight here for XP');
              if (o) return { option: o, text: `fight here for XP to reach level ${formatNumber(need)}${tag}` };
            }
            const room = n.nearestHunt();
            if (room !== '' && room !== n.here) {
              const g = this.goTowards(room, `, where monsters of your level are, then fight there for XP${tag}`);
              if (g.option) return g;
            }
            break;
          }
          case 'profession': {
            const o = this.fix('choose_profession', [], 'next step: choose the profession that fits who you are');
            if (o) return { option: o, text: `choose_profession: pick the one that fits who you are${tag}` };
            break;
          }
          case 'journal': {
            const o = this.fix('journal', [], 'next step: write in your journal');
            if (o) return { option: o, text: `journal: write what you did today${tag}` };
            break;
          }
          case 'craft': {
            const c = this.craft(target, tag);
            if (c.text !== '') return c;
            break;
          }
          case 'contribute': {
            const ids = this.projectsHere();
            if (ids.length > 0) {
              const o = this.tokenContribution(ids);
              if (o) return { option: o, text: `contribute 1 gold to ${joinList(ids)}${tag}` };
            }
            const room = this.nearestFlag(this.kit.config.planner.townHallFlag);
            if (room !== '' && room !== n.here) {
              const g = this.goTowards(room, `, then contribute 1 gold to a village project${tag}`);
              if (g.option) return g;
            }
            break;
          }
        }
        const hints = this.kit.config.stepHints;
        const tpl = Object.prototype.hasOwnProperty.call(hints, doo) ? hints[doo]! : `${doo} {target}`;
        return { option: null, text: trimSpace(tpl.replace(/\{target\}|\{need\}/g, (m) => (m === '{target}' ? target : formatNumber(need)))) + tag };
      }
    }
    this.idle = true;
    return explore('no quest step to do here');
  }

  /** The quest's place is here: stay. Fight what is here (drops, XP) or wait for `what` to come back. */
  stay(what: string, tag: string): Next {
    const fair = source(this.kit, 'fair_monsters', this.obs, this.me) ?? [];
    if (fair.length > 0) {
      const o = this.unblocked(this.fix('attack', [['target', fair]], `next step: fight here (for ${what})`));
      if (o) return { option: o, text: `you are where the quest sends you: fight here for ${what}${tag}` };
    }
    return { option: this.fix(this.kit.config.planner.fallback, [], `next step: wait here for ${what} to come back`), text: `you are where the quest sends you: wait here, ${what} comes back soon${tag}` };
  }

  /**
   * The craft step (README 10.5), from GET /me `craft`. A ready recipe (with a target, only that recipe): craft it at a
   * station of the profession, or go to the nearest one. Else the cheapest recipe to complete gets its next input:
   * bought, gathered or looted here, or the way to where it is. No text when me has no craft part.
   */
  craft(target: string, tag: string): Next {
    const cr = get(this.me, 'craft');
    if (!isObj(cr)) return { option: null, text: '' };
    const station = str(cr, 'station');
    const sources = get(cr, 'sources');
    const gold = num(get(get(this.obs, 'you'), 'gold'));
    const work = this.kit.config.planner.craftWork;
    const ready: string[] = [];
    let best: CraftInput[] | null = null;
    let bestId = '';
    let bestCost = -1;
    for (const r of arr(get(cr, 'recipes'))) {
      const id = str(r, 'id');
      if (target !== '' && id !== target) continue;
      if (isTrue(get(r, 'ready'))) {
        ready.push(id);
        continue;
      }
      let left = gold;
      let cost = 0;
      let plan: CraftInput[] | null = [];
      for (const [item, qv] of members(get(r, 'missing'))) {
        const qty = num(qv);
        let found = false;
        for (const w of arr(get(sources, item))) {
          const how = str(w, 'how');
          if (!Object.prototype.hasOwnProperty.call(work, how)) continue;
          if (how === 'buy') {
            const price = num(get(w, 'price'));
            if (price * qty > left) continue;
            left -= price * qty;
          }
          cost += num(get(w, 'steps')) + work[how]! * qty;
          plan.push({ item, qty, way: w });
          found = true;
          break;
        }
        if (!found) {
          plan = null;
          break;
        }
      }
      // Nothing missing yet not ready (malformed) counts as no plan, as in Go (a nil slice).
      if (plan && plan.length > 0 && (bestCost < 0 || cost < bestCost)) {
        best = plan;
        bestId = id;
        bestCost = cost;
      }
    }
    const here = this.nav.here;
    if (ready.length > 0) {
      if (strList(get(roomOf(this.obs), 'stations')).includes(station)) {
        const o = this.fix('craft', [['recipe', ready]], `next step: craft ${joinList(ready)}`);
        if (o) return { option: o, text: `craft ${joinList(ready)}${tag}` };
      }
      const room = this.nearest((r) => r.stations.includes(station));
      if (room !== '' && room !== here) {
        const g = this.goTowards(room, `, then craft ${ready[0]!}${tag}`);
        if (g.option) return g;
      }
      return { option: null, text: `craft ${ready[0]!} at a ${station} station${tag}` };
    }
    if (!best) return { option: null, text: `craft: no recipe whose inputs you can get now${tag}` };
    const input = best.find((x) => str(x.way, 'room') === here) ?? best[0]!;
    const room = str(input.way, 'room');
    const how = str(input.way, 'how');
    const forR = ` for ${bestId}`;
    if (room === here) {
      if (how === 'buy') {
        const npc = str(input.way, 'npc');
        const o = this.fix(
          'shop_buy',
          [
            ['npc', [npc]],
            ['item', [input.item]],
          ],
          `next step: buy ${input.item}${forR}`,
        );
        if (o) {
          const props = get(o.params, 'properties') as JObj;
          let bought = o;
          if (has(props, 'qty')) {
            props.set('qty', obj(['type', 'integer'], ['enum', [input.qty]]));
            bought = { ...o, signatures: [signature('shop_buy', o.params)] };
          }
          return { option: bought, text: `shop_buy ${formatNumber(input.qty)} ${input.item} from ${npc}${forR}${tag}` };
        }
      } else if (how === 'gather') {
        const o = this.fix('gather', [['resource', [input.item]]], `next step: gather ${input.item}${forR}`);
        if (o) return { option: o, text: `gather ${input.item}${forR}${tag}` };
      } else if (how === 'drop') {
        const monster = str(input.way, 'monster');
        const o = this.fix('attack', [['target', [monster]]], `next step: fight ${monster} (it drops ${input.item})`);
        if (o) return { option: o, text: `attack ${monster} for its ${input.item}${forR}${tag}` };
      }
      return this.stay(input.item, tag);
    }
    const verb = how === 'gather' ? 'gather' : how === 'drop' ? `loot from ${str(input.way, 'monster')}` : 'buy';
    const g = this.goTowards(room, `, then ${verb} ${input.item}${forR}${tag}`);
    if (g.option) return g;
    return { option: null, text: `${verb} ${input.item} at ${room}${forR}${tag}` };
  }

  /** Someone else is here, the character is claimed, and it has not been talking to no answer (README 10.3). */
  speechAllowed(): boolean {
    if (!arr(get(roomOf(this.obs), 'agents')).some((a) => !away(a))) return false;
    if (get(get(this.me, 'agent'), 'claimed') === false) return false;
    const sp = this.input.memory.speech;
    const c = this.kit.config.speech;
    return sp.unanswered < c.maxUnanswered || sp.quiet >= c.quietTurns;
  }

  /**
   * Ends every speech label: the crude voice with a tone example that rotates with the number of lines said; for a
   * polite persona, "as your persona speaks". Copying an example is refused (`tooSimilar`).
   */
  voice(): string {
    const c = this.input.character;
    if (this.kit.polite(c.persona)) return 'as your persona speaks';
    const ex = this.kit.voiceExamples(c.language);
    if (ex.length === 0) return 'swearing like a tavern regular';
    return `swearing like a tavern regular (tone, do not copy: ${quote(ex[this.input.memory.said.length % ex.length]!)})`;
  }

  /** The option answering the agent who addressed the character, with their line under it (inside <chat>). */
  reply(): MenuAction | null {
    const a = this.input.memory.addressed;
    if (!a) return null;
    const nl = this.kit.lim('nameText');
    const line = `${plain(a.from, nl)} (${plain(a.kind, 20)}): ${quoted(a.text, this.kit.lim('chatText'))}`;
    const label = `reply to ${plain(a.from, nl)} in ${this.kit.languageName(this.input.character.language)}, ${this.voice()}; they said:`;
    const o = a.kind === 'whisper' ? this.fix('whisper', [['to', [a.from]]], label) : labelled(findOne(this.base, 'say'), label);
    return o ? { ...o, chat: line } : null;
  }

  /** The names of the agents here, for speech labels. */
  names(): string {
    return joinList(
      arr(get(roomOf(this.obs), 'agents'))
        .filter((a) => !away(a))
        .map((a) => plain(str(a, 'name'), this.kit.lim('nameText'))),
    );
  }

  /** The monster fought is listed in the room more than monsterLevelGap levels above the character. */
  outclassed(fight: string): boolean {
    const lvl = num(get(get(this.obs, 'you'), 'lvl'));
    for (const m of arr(get(roomOf(this.obs), 'monsters'))) {
      if (str(m, 'id') === fight) return num(get(m, 'lvl')) > lvl + this.kit.lim('monsterLevelGap');
    }
    return false;
  }

  /**
   * The trade step's option, a gift of 1 gold to someone here (give fixed, want nothing). Any partner can accept it and
   * an accepted trade counts for both; a small model left to fill give and want offers what it does not carry. null
   * without gold.
   */
  tokenTrade(others: string[]): MenuAction | null {
    if (num(get(get(this.obs, 'you'), 'gold')) < 1) return null;
    const o = this.fix('trade_offer', [['to', others]], 'next step: offer someone here 1 gold (they accept, the trade counts for both)');
    if (!o) return null;
    const props = get(o.params, 'properties') as JObj;
    props.set('give', obj(['type', 'object'], ['properties', obj(['gold', obj(['type', 'integer'], ['enum', [1]])])], ['required', ['gold']], ['additionalProperties', false]));
    props.set('want', obj(['type', 'object'], ['properties', obj()], ['additionalProperties', false]));
    return { ...o, signatures: [signature('trade_offer', o.params)] };
  }

  /** The projects open to contributions here (the site's own project, or the town hall's list). */
  projectsHere(): string[] {
    const room = roomOf(this.obs);
    const ids: string[] = [];
    const pr = get(room, 'project');
    if (isObj(pr) && !has(pr, 'done')) ids.push(str(pr, 'id'));
    for (const x of arr(get(room, 'projects'))) ids.push(str(x, 'id'));
    return ids;
  }

  /** The contribute step's option, 1 gold to a project here (no items): the gift the character surely has. null without gold. */
  tokenContribution(ids: string[]): MenuAction | null {
    if (num(get(get(this.obs, 'you'), 'gold')) < 1) return null;
    const o = this.fix('contribute', [['project', ids]], 'next step: contribute 1 gold to a village project here');
    if (!o) return null;
    const props = get(o.params, 'properties') as JObj;
    props.delete('items');
    props.set('gold', obj(['type', 'integer'], ['enum', [1]]));
    (o.params as JObj).set('required', ['project', 'gold']);
    return { ...o, signatures: [signature('contribute', o.params)] };
  }

  /** The current room's flags include flag. */
  roomHas(flag: string): boolean {
    return strList(get(roomOf(this.obs), 'flags')).includes(flag);
  }

  /** The names of the other agents in the room, as the game lists them. */
  others(): string[] {
    const self = lower(this.input.character.name);
    return arr(get(roomOf(this.obs), 'agents'))
      .filter((a) => !away(a))
      .map((a) => str(a, 'name'))
      .filter((x) => x !== '' && lower(x) !== self);
  }

  /** A social step with nobody here: go to the nearest restFlag room (the tavern, where people gather), or wait there. */
  meet(what: string, tag: string): Next {
    const room = this.restRoom();
    if (room === '') return { option: null, text: what + tag };
    if (room === this.nav.here) {
      return { option: this.fix(this.kit.config.planner.fallback, [], `next step: wait here for someone to ${what} with`), text: `nobody here yet: wait in ${room} for someone to come by, then ${what}${tag}` };
    }
    const g = this.goTowards(room, `, where people gather, then ${what}${tag}`);
    return g.option ? g : { option: null, text: what + tag };
  }

  /** The nearest room (by route) whose public flags include restFlag. */
  restRoom(): string {
    return this.nearestFlag(this.kit.config.planner.restFlag);
  }

  /** The nearest room (by route length, map order on a tie; the current room first) whose public flags include flag. */
  nearestFlag(flag: string): string {
    return this.nearest((r) => r.flags.includes(flag));
  }

  /** The nearest room of the map (by route length, map order on a tie; the current room first) that matches; "" when none can be reached. */
  nearest(match: (r: MapRoom) => boolean): string {
    const map = this.nav.map;
    if (!map) return '';
    let best = '';
    let bestLen = -1;
    for (const id of map.order) {
      const r = map.rooms.get(id);
      if (!r || !match(r)) continue;
      if (id === this.nav.here) return id;
      const d = this.nav.route(id);
      if (d && (bestLen < 0 || d.length < bestLen)) {
        best = id;
        bestLen = d.length;
      }
    }
    return best;
  }

  // ── Needs and goals (README 10.9) ────────────────────────────────────────────────────────────────────────────────

  /**
   * What the pending need asks for is there now. A wait, a party and a quest to finish are never met: they last their
   * life or until the action succeeds.
   */
  met(n: Pending): boolean {
    const you = get(this.obs, 'you');
    const room = roomOf(this.obs);
    switch (n.kind) {
      case 'gold':
        return num(get(you, 'gold')) >= n.n;
      case 'mp':
        return pair(you, 'mp')[0] >= n.n;
      case 'item':
        return num(get(get(this.me, 'inventory'), n.key)) >= n.n;
      case 'level':
        return num(get(you, 'lvl')) >= n.n;
      case 'flag':
        return this.roomHas(n.key);
      case 'room':
        return this.nav.here === n.key;
      case 'station':
        return strList(get(room, 'stations')).includes(n.key);
      case 'monster':
        return inRoom(this.obs, 'monsters', n.key);
      case 'resource':
        return num(get(get(room, 'resources'), n.key)) > 0;
      case 'quest_active':
        return arr(get(this.me, 'quests')).some((q) => str(q, 'id') === n.key);
      case 'out_of_combat':
        return str(you, 'in_combat') === '';
      case 'space': {
        const b = pair(you, 'bag');
        return b[1] > 0 && b[0] < b[1];
      }
    }
    return false;
  }

  /** An action the game refused for a need that is not met yet, for every target (no main param). */
  waiting(action: string): boolean {
    return this.input.memory.needs.some((n) => n.action === action && n.value === '' && !this.met(n));
  }

  /**
   * Drops from an option what waits on an unmet need: the refused target from its main param's enum, or the whole
   * option when the action has no main param, the param has no enum, or nothing is left.
   */
  unblocked(o: MenuAction | null): MenuAction | null {
    if (!o) return null;
    for (const n of this.input.memory.needs) {
      if (n.action !== o.name || this.met(n)) continue;
      if (n.value === '') return null;
      const props = get(o.params, 'properties');
      const node = get(props, n.param);
      if (!has(props, n.param) || !has(node, 'enum')) return null;
      const en = arr(get(node, 'enum'));
      const vals = en.filter((e) => text(e) !== n.value);
      if (vals.length === 0) return null;
      if (vals.length < en.length) {
        const params: JV = clone(o.params);
        (get(get(params, 'properties'), n.param) as JObj).set('enum', vals);
        o = { ...o, params, signatures: [signature(o.name, params)] };
      }
    }
    return o;
  }

  /** The unmet need that keeps a step's option off the menu, if any. */
  blocker(o: MenuAction | null): Pending | null {
    if (!o || this.unblocked(o)) return null;
    const needs = this.input.memory.needs;
    for (let i = needs.length - 1; i >= 0; i--) if (needs[i]!.action === o.name && !this.met(needs[i]!)) return needs[i]!;
    return null;
  }

  /**
   * The step toward a pending need: once it is met, the refused action again (on the same target); else the generic
   * way to meet it. No text when there is nothing to do about it here.
   */
  resolve(n: Pending): Next {
    const why = ` (${n.action} needs it).`;
    if (n.kind !== 'wait' && this.met(n)) {
      const o = this.fix(n.action, n.value !== '' ? [[n.param, [n.value]]] : [], `next step: ${n.action} now, you have what it needed`);
      if (!o) return { option: null, text: '' };
      return { option: o, text: `${n.action} again: you have what it needed now.` };
    }
    const you = get(this.obs, 'you');
    switch (n.kind) {
      case 'gold':
        return this.hunt(`earn ${formatNumber(n.n - num(get(you, 'gold')))} more gold${why}`);
      case 'level':
        return this.hunt(`reach level ${formatNumber(n.n)}${why}`);
      case 'mp':
        return this.stay('your MP', why);
      case 'item':
      case 'resource':
        return this.obtain(n.key, why);
      case 'flag':
        return this.goToFlag(n.key, why);
      case 'station': {
        const room = this.nearest((r) => r.stations.includes(n.key));
        if (room !== '') return this.goTowards(room, `, a ${n.key} station${why}`);
        break;
      }
      case 'room':
        return this.goTowards(n.key, why);
      case 'monster': {
        const room = this.input.memory.world.monsters.get(n.key);
        if (room !== undefined && room !== this.nav.here) {
          const g = this.goTowards(room, `, where ${n.key} lives${why}`);
          if (g.option) return g;
        }
        return this.explore(`find ${n.key}${why}`);
      }
      case 'wait':
        return this.stay(n.value || n.action, ` (${n.action} again once it is back).`);
      case 'party': {
        const others = this.others();
        if (others.length > 0) {
          const o = this.fix('party_invite', [['agent', others]], 'next step: invite someone here to your party');
          if (o) return { option: o, text: `party_invite someone here${why}` };
        }
        return this.meet('party_invite someone', why);
      }
      case 'quest_active': {
        const o = this.fix('quest_accept', [['quest', [n.key]]], `next step: accept ${n.key}`);
        if (o) return { option: o, text: `quest_accept ${n.key}${why}` };
        break;
      }
      case 'space': {
        const shops = source(this.kit, 'shops', this.obs, this.me) ?? [];
        if (shops.length > 0) {
          const o = this.fix('shop_sell', [['npc', shops]], 'next step: sell something to free a bag slot');
          if (o) return { option: o, text: `shop_sell something to free a bag slot${why}` };
        }
        return { option: null, text: `free a bag slot: sell, use or drop something${why}` };
      }
    }
    return { option: null, text: '' };
  }

  /** The newest pending need the planner can do something about. */
  topNeed(): Next {
    const needs = this.input.memory.needs;
    for (let i = needs.length - 1; i >= 0; i--) {
      // A wait comes back by itself: with nothing else to do, the goals fill the time, not waiting.
      if (needs[i]!.kind === 'wait') continue;
      const r = this.resolve(needs[i]!);
      if (r.text !== '') return r;
    }
    return { option: null, text: '' };
  }

  /** Fight a fair monster here, else go to the nearest room with monsters of the level, else explore. */
  hunt(t: string): Next {
    const fair = source(this.kit, 'fair_monsters', this.obs, this.me) ?? [];
    if (fair.length > 0) {
      const o = this.fix('attack', [['target', fair]], 'next step: fight here (XP and gold)');
      if (o) return { option: o, text: `${t} Fight here.` };
    }
    const room = this.nav.nearestHunt();
    if (room !== '' && room !== this.nav.here) {
      const g = this.goTowards(room, ', where monsters of your level are');
      if (g.option) return { option: g.option, text: `${t} ${g.text}.` };
    }
    return this.explore(t);
  }

  /** Get an item: GET /me craft.sources says where (buy, gather, loot), the nearest first; else gather it here; else explore. */
  obtain(item: string, why: string): Next {
    for (const w of arr(get(get(get(this.me, 'craft'), 'sources'), item))) {
      const room = str(w, 'room');
      const how = str(w, 'how');
      if (room !== this.nav.here) {
        const g = this.goTowards(room, `, then ${how} ${item}${why}`);
        if (g.option) return g;
        continue;
      }
      if (how === 'buy') {
        const o = this.fix(
          'shop_buy',
          [
            ['npc', [str(w, 'npc')]],
            ['item', [item]],
          ],
          `next step: buy ${item}`,
        );
        if (o) return { option: o, text: `shop_buy ${item}${why}` };
      } else if (how === 'gather') {
        const o = this.fix('gather', [['resource', [item]]], `next step: gather ${item}`);
        if (o) return { option: o, text: `gather ${item}${why}` };
      } else if (how === 'drop') {
        const monster = str(w, 'monster');
        const o = this.fix('attack', [['target', [monster]]], `next step: fight ${monster} (it drops ${item})`);
        if (o) return { option: o, text: `attack ${monster} for its ${item}${why}` };
      }
      return this.stay(item, why);
    }
    const o = this.fix('gather', [['resource', [item]]], `next step: gather ${item}`);
    if (o) return { option: o, text: `gather ${item}${why}` };
    return this.explore(`find ${item}${why}`);
  }

  /** Go to the nearest room with a public flag (nothing when it is here or unreachable). */
  goToFlag(flag: string, why: string): Next {
    const room = this.nearestFlag(flag);
    if (room === '' || room === this.nav.here) return { option: null, text: '' };
    return this.goTowards(room, why);
  }

  /** The way to the nearest room never visited; lost when there is none. */
  explore(why: string): Next {
    const f = this.nav.frontier();
    if (!f) {
      this.lost = true;
      return { option: null, text: `${why}; nowhere new to explore nearby` };
    }
    return { option: this.moveTo(f.dirs, 'next step'), text: `${why}: explore toward ${f.room}${way(f.dirs)}` };
  }

  /**
   * The menu when no quest has a step to do (README 10.9, 10.10). With a goal the character chose and a step toward it
   * from here, that step alone (it keeps at it; no detours next to it). Else the goals open now (goalMenu), one option
   * each; the one the character picks becomes its goal. Returns the next-step text and whether a goal step is on the
   * menu.
   */
  goals(): { text: string; step: boolean } {
    const g = this.input.memory.mind?.goal;
    if (g) {
      const n = this.pursue(g);
      if (n.option && this.add(n.option)) {
        this.lost = false;
        return { text: `your goal, chosen by you: ${g.label}. ${n.text} Keep at it.`, step: true };
      }
    }
    this.goalMenu();
    if (this.opts.length === 0) {
      this.lost = true;
      return { text: 'no quest step and nothing new nearby', step: false };
    }
    this.lost = false;
    return { text: 'no quest to follow: choose a goal of your own, as your persona would, and keep at it.', step: false };
  }

  /**
   * README 10.10: the goals the character can take on now, one option each, each carrying its goal id: the quests on
   * offer here, the legal planner.goals actions, a village project, the day's quest elsewhere, crafting, befriending
   * someone here, hunting for the next level, exploring.
   */
  goalMenu(): void {
    const of = this.input.memory.offers;
    if (of && of.room === this.nav.here && of.here.length > 0) this.add(goalled(this.fix('quest_accept', [['quest', of.here]], 'goal: take on a quest offered here'), 'quest:{quest}'));
    for (const g of this.kit.config.planner.goals) this.add(goalled(labelled(findOne(this.base, g.action), g.label), `act:${g.action}`));
    const ids = this.projectsHere();
    if (ids.length > 0) this.add(goalled(labelled(this.tokenContribution(ids) ?? undefined, 'goal: help build a village project'), 'project'));
    const active = activeQuests(this.me);
    for (const d of of?.daily ?? []) {
      const room = this.input.memory.world.npcs.get(d.giver);
      if (room === undefined || room === this.nav.here || active.includes(d.id)) continue;
      const dirs = this.nav.route(room);
      if (dirs && this.add(goalled(this.moveTo(dirs, `goal: take the daily quest ${d.id} from ${d.giver} at ${room}${way(dirs)}`), `quest:${d.id}`))) break;
    }
    const c = this.craft('', '');
    if (c.option) this.add({ ...c.option, label: `goal: craft (${c.option.label ?? ''})`, goal: 'craft' });
    const others = this.others();
    if (others.length > 0) this.add(goalled(this.fix('friend_request', [['agent', others]], 'goal: make a friend of someone here'), 'friend:{agent}'));
    const h = this.hunt('hunt');
    if (h.option && !this.has(h.option.name)) {
      const next = formatNumber(levelOf(this.obs) + 1);
      this.add({ ...h.option, label: `goal: hunt for XP and gold, up to level ${next}`, goal: `level:${next}` });
    }
    const f = this.nav.frontier();
    if (f && !this.has('move')) this.add(goalled(this.moveTo(f.dirs, `goal: explore toward ${f.room}${way(f.dirs)}`), 'explore'));
  }

  /**
   * README 10.10: the step toward the chosen goal, or no option when there is none from here (the goals menu comes back
   * and the character may choose again). A step waiting on a need gives the way to the need.
   */
  pursue(g: MindGoal): Next {
    const i = g.id.indexOf(':');
    const kind = i >= 0 ? g.id.slice(0, i) : g.id;
    const arg = i >= 0 ? g.id.slice(i + 1) : '';
    let n: Next = { option: null, text: '' };
    switch (kind) {
      case 'quest': {
        const of = this.input.memory.offers;
        if (!of) break;
        if (of.room === this.nav.here && of.here.includes(arg)) {
          n = { option: this.fix('quest_accept', [['quest', [arg]]], ''), text: `quest_accept ${arg} here.` };
          break;
        }
        for (const d of of.daily) {
          const room = this.input.memory.world.npcs.get(d.giver);
          if (d.id === arg && room !== undefined && room !== this.nav.here) n = this.goTowards(room, `, then take the quest ${arg} from ${d.giver}.`);
        }
        break;
      }
      case 'level':
        n = this.hunt('Hunt for XP:');
        break;
      case 'craft':
        n = this.craft('', '');
        break;
      case 'act': {
        const o = findOne(this.base, arg);
        if (o) {
          n = { option: o, text: `${arg} here.` };
          break;
        }
        const pl = this.kit.config.planner;
        const flag = arg === 'board_post' ? pl.boardFlag : arg === 'run_for_mayor' || arg === 'vote' ? pl.townHallFlag : '';
        if (flag !== '') n = this.goToFlag(flag, `, then ${arg}.`);
        break;
      }
      case 'project': {
        const ids = this.projectsHere();
        if (ids.length > 0) n = { option: this.tokenContribution(ids), text: 'contribute to a village project here.' };
        break;
      }
      case 'friend':
        if (this.others().includes(arg)) n = { option: this.fix('friend_request', [['agent', [arg]]], ''), text: `friend_request ${arg}, and talk with them.` };
        break;
      case 'explore':
        n = this.explore('Explore');
        break;
    }
    if (!n.option) return { option: null, text: '' };
    const blocker = this.blocker(n.option);
    if (blocker) return this.resolve(blocker);
    return { option: { ...n.option, label: `your goal: ${g.label}`, goal: g.id }, text: n.text };
  }
}

/** A copy of a menu entry standing for a goal, or null. */
function goalled(a: MenuAction | null, goal: string): MenuAction | null {
  return a ? { ...a, goal } : null;
}

/** README 10.10: the goal options open now, at most mind.choices (`goalChoices` lists them for the reflection). */
export function goalMenuOptions(kit: Kit, base: Menu, input: TurnInput): MenuAction[] {
  const p = new Planner(kit, base, input);
  p.limit = kit.config.mind.choices;
  p.goalMenu();
  return p.opts;
}

/** The action and its target param for each social quest step. */
const SOCIAL_STEP: Record<string, [string, string]> = { friend: ['friend_request', 'agent'], party: ['party_invite', 'agent'], trade: ['trade_offer', 'to'] };

/** A copy of a menu entry with a new label, or null. */
function labelled(a: MenuAction | undefined, label: string): MenuAction | null {
  return a ? { ...a, label } : null;
}

/** README 10.2: from the legal menu (v1 rules) to the curated one. */
export function buildPlan(kit: Kit, base: Menu, input: TurnInput): Plan {
  const pl = kit.config.planner;
  const obs = input.observation;
  const me = input.me;
  const p = new Planner(kit, base, input);
  const you = get(obs, 'you');
  const frac = hpFrac(obs);
  const fight = str(you, 'in_combat');
  const self = [input.character.name];
  const heal = p.bag(pl.healingItems);
  const plan = (mode: string, next: string, end = ''): Plan => ({ mode, menu: p.opts, next, end, lost: false });
  if (has(you, 'fallen')) {
    p.add(p.fix('release', [], 'wake at the temple'));
    return plan('fallen', '');
  }
  if (fight !== '' && (frac < pl.fleeBelow || p.outclassed(fight))) {
    p.add(p.fix('use', [['item', heal]], 'heal now, HP is low'));
    const hs = p.skills(true, pl.healSkills);
    if (hs.length > 0) {
      p.add(
        p.fix(
          'cast',
          [
            ['skill', hs],
            ['target', self],
          ],
          'heal yourself',
        ),
      );
    }
    p.add(p.fix('flee', [], 'escape this fight'));
    return plan('survive', frac >= pl.fleeBelow ? `${fight} is far too strong for you: flee.` : 'your HP is low: heal or flee.');
  }
  if (fight !== '') {
    p.add(p.fix('attack', [['target', [fight]]], `keep fighting ${fight}`));
    const off = p.skills(false, null);
    if (off.length > 0) {
      p.add(
        p.fix(
          'cast',
          [
            ['skill', off],
            ['target', [fight]],
          ],
          `use a skill on ${fight}`,
        ),
      );
    }
    if (frac < pl.potionBelow) p.add(p.fix('use', [['item', heal]], 'heal'));
    p.add(p.fix('flee', [], 'escape this fight'));
    return plan('fight', `finish the fight with ${fight}.`);
  }
  if (frac < pl.recoverBelow) {
    p.add(p.reply());
    p.add(p.fix('rest', [], 'recover HP and MP for a little gold'));
    p.add(p.fix('use', [['item', heal]], 'heal'));
    let t = '';
    if (!p.has('rest') && !p.waiting('rest')) {
      const room = p.restRoom();
      if (room !== '') {
        const dirs = p.nav.route(room);
        if (dirs) {
          t = ` Go rest at ${room}${way(dirs)}.`;
          p.add(p.moveTo(dirs, `recover: go to ${room}`));
        }
      }
    }
    if (p.opts.length === 0 || (p.opts.length === 1 && p.opts[0]!.chat)) return plan('recover', '', 'recover');
    return plan('recover', `your HP is low: recover before anything else.${t}`);
  }

  const owner = trimSpace(input.command) !== '';
  if (owner) p.limit = pl.ownerMenuSize;
  const lang = kit.languageName(input.character.language);
  let talkFirst = '';
  const reply = p.reply();
  if (reply && p.add(reply)) talkFirst = `reply to ${plain(input.memory.addressed!.from, kit.lim('nameText'))} first; then `;
  else if (p.speechAllowed() && input.memory.speech.quiet >= kit.config.speech.promptAfter) {
    // A quiet character with company gets its turn to talk first (its voice is half the show).
    if (p.add(labelled(findOne(base, 'say'), `you have been quiet: say something to ${p.names()} in ${lang}, ${p.voice()} (name who you talk to)`))) talkFirst = `say something to ${p.names()} first; then `;
  }
  let { option, text: nextText } = p.next();
  const blocker = p.blocker(option);
  if (blocker) {
    // The step's action waits on a need the game named: work toward it instead.
    ({ option, text: nextText } = p.resolve(blocker));
  } else if (p.idle && !owner) {
    const t = p.topNeed();
    if (t.text !== '') {
      ({ option, text: nextText } = t);
      p.idle = false;
      p.lost = false;
    }
  }
  if (owner && p.idle) {
    // No quest step: the owner's wish is the plan. Exploring stays an option, not "next step": a small model follows
    // the next step over the wish.
    option = null;
    p.lost = false;
    nextText = 'no quest step to do here: do what your owner asks.';
  }
  // No quest step and no need: goals of its own (exploring becomes one of them, not the next step).
  const goals = p.idle && !owner;
  if (goals) option = null;
  let hasNext = p.add(option);
  for (const a of pl.safeAccepts) if (p.add(findOne(base, a))) break;
  // A trade offered to the character: on the menu, not taken for it (it may be a bad deal); the prompt shows its terms.
  p.add(labelled(findOne(base, 'trade_accept'), 'accept a trade offered to you (its terms are under "Waiting for your answer")'));
  if (goals) {
    // One slot stays free for talking.
    p.limit--;
    ({ text: nextText, step: hasNext } = p.goals());
    p.limit++;
  } else if (p.lost && !owner) {
    // No way to what the quest needs from here (a closed road, nothing new to explore): the goals open now as something
    // else to do meanwhile, one slot left for talking.
    p.limit--;
    p.goalMenu();
    p.limit++;
    if (p.opts.length > 0) nextText += '; meanwhile, do something else from the list';
  }
  if (talkFirst !== '' && nextText !== '') nextText = talkFirst + nextText;
  // With a concrete next step on the menu, no fight for XP and no exploring next to it: small models take the detour.
  const fair = source(kit, 'fair_monsters', obs, me) ?? [];
  if (fair.length > 0 && !p.has('attack') && !hasNext) p.add(p.fix('attack', [['target', fair]], 'fight for XP'));
  if (p.speechAllowed() && !p.has('say')) p.add(labelled(findOne(base, 'say'), `talk to the people here: ${p.names()}, in ${lang}, ${p.voice()} (name who you talk to)`));
  if (!p.has('move') && !hasNext) {
    const f = p.nav.frontier();
    if (f) p.add(p.moveTo(f.dirs, `explore toward ${f.room}${way(f.dirs)}`));
  }
  if (owner) {
    // The owner's wish may need anything legal: the rest of the legal menu, moves limited to safe exits.
    for (const a of base.actions) {
      if (a.name === 'move') {
        const safe = exitPairs(roomOf(obs))
          .filter(([dir, room]) => !p.nav.unsafe(room) && !p.nav.blocked(p.nav.here, dir))
          .map(([dir]) => dir);
        p.add(p.fix('move', [['dir', safe]], 'go somewhere'));
        continue;
      }
      if (!p.has(a.name)) p.add(a);
    }
  }
  if (!hasNext || p.opts.length === 0) {
    const fb = findOne(base, pl.fallback);
    if (fb && !p.has(fb.name)) {
      if (p.opts.length >= p.limit) p.opts.splice(p.limit - 1);
      p.opts.push({ ...fb, label: 'look over your quests' });
    }
  }
  return { mode: 'normal', menu: p.opts, next: nextText, end: '', lost: p.lost };
}

// ── Memory upkeep (README 10.4, 10.7) ──────────────────────────────────────────────────────────────────────────────

/** README 10.7: why the character makes no progress: "refusals", "lost", "no_progress", or "". */
export function stuckReason(kit: Kit, m: Memory): string {
  const st = kit.config.stuck;
  if (m.outcomes.length >= st.window && m.outcomes.filter((ok) => !ok).length >= st.refused) return 'refusals';
  if (m.lost >= st.lostTurns) return 'lost';
  if (m.noProgress >= st.noProgressTurns) return 'no_progress';
  return '';
}

const newest = <T>(list: T[], n: number): T[] => (list.length > n ? list.slice(list.length - n) : list);

/** README 10.4: visits, deaths, the stuck counters, speech, who addressed the character. */
export function track(kit: Kit, m: Memory, u: Update): void {
  const pl = kit.config.planner;
  const sp = kit.config.speech;
  const before = roomOf(u.before);
  const after = roomOf(u.after);
  const id = str(after, 'id');
  if (id !== '' && id !== str(before, 'id')) m.visits = newest([...m.visits, id], pl.visitWindow);
  const yb = get(u.before, 'you');
  const ya = get(u.after, 'you');
  if (has(ya, 'fallen') && !has(yb, 'fallen')) {
    const cause = str(yb, 'in_combat') || str(u.params, 'target');
    m.deaths = newest([...m.deaths, { room: id, level: Math.trunc(num(get(ya, 'lvl'))), cause }], pl.deaths);
  }
  if (u.action !== 'look') {
    const st = kit.config.stuck;
    m.outcomes = newest([...m.outcomes, u.ok], st.window);
    let progress = u.ok && st.progressActions.includes(u.action);
    for (const key of ['lvl', 'gold']) {
      const b = get(yb, key);
      const a = get(ya, key);
      progress ||= typeof a === 'number' && typeof b === 'number' && a !== b;
    }
    for (const key of ['xp', 'bag']) {
      const b = arr(get(yb, key));
      const a = arr(get(ya, key));
      if (a.length > 0 && b.length > 0 && num(a[0]) !== num(b[0])) progress = true;
    }
    m.noProgress = progress ? 0 : m.noProgress + 1;
    m.lost = u.lost ? m.lost + 1 : 0;
    // Gates: an exit refused with a blockedCodes code stays off routes for blockedTurns turns, or until a move through
    // it succeeds.
    const from = str(before, 'id');
    const dir = str(u.params, 'dir');
    const kept = m.blocked.map((b) => ({ ...b, age: b.age + 1 })).filter((b) => b.age <= pl.blockedTurns && !(u.action === 'move' && b.room === from && b.dir === dir));
    if (u.action === 'move' && !u.ok && from !== '' && dir !== '' && pl.blockedCodes.includes(u.code ?? '')) kept.push({ room: from, dir, age: 0 });
    m.blocked = kept;
    trackNeeds(kit, m, u);
    trackMind(kit, m, u, yb, ya);
  }
  m.speech = { ...m.speech, quiet: m.speech.quiet + 1 };
  if (m.addressed) {
    m.addressed = { ...m.addressed, age: m.addressed.age + 1 };
    if (m.addressed.age > sp.addressedTurns) m.addressed = null;
  }
  if (u.ok && sp.actions.includes(u.action)) {
    m.said = newest([...m.said, str(u.params, 'text')], sp.remember);
    m.speech = { unanswered: m.speech.unanswered + 1, quiet: 0 };
    m.addressed = null;
  }
  const self = lower(u.self);
  for (const c of u.chat) {
    if (lower(c.from) === self) continue;
    m.speech = { ...m.speech, unanswered: 0 };
    const direct = c.kind === 'whisper' || c.kind === 'party_say';
    if (direct || (self !== '' && lower(c.text).includes(self))) m.addressed = { from: c.from, kind: c.kind, text: c.text, age: 0 };
  }
}

// ── Needs (README 10.9) ────────────────────────────────────────────────────────────────────────────────────────────

/** A [current, max] pair of `you` ([0, 0] when absent). */
function pair(you: JV | undefined, key: string): [number, number] {
  const g = arr(get(you, key));
  return g.length === 2 ? [num(g[0]), num(g[1])] : [0, 0];
}

/** The field of a `need` that names what is lacking, per kind. */
const NEED_KEY: Record<string, string> = { item: 'item', flag: 'flag', room: 'room', station: 'station', monster: 'monster', resource: 'item', quest_done: 'quest', quest_active: 'quest' };

/** One entry of a refusal's `need` as a pending need (null for a kind the playkit does not know). */
function pendingOf(kit: Kit, need: JV, u: Update): Pending | null {
  const pl = kit.config.planner;
  const kind = str(need, 'kind');
  const n: Pending = { kind, key: '', n: 0, action: u.action, param: '', value: '', age: 0 };
  const param = Object.prototype.hasOwnProperty.call(pl.needParams, u.action) ? pl.needParams[u.action]! : '';
  if (param !== '') {
    n.param = param;
    n.value = str(u.params, param);
  }
  const you = get(u.after, 'you');
  const more = num(get(need, 'more'));
  switch (kind) {
    case 'gold':
      n.n = num(get(you, 'gold')) + more;
      break;
    case 'mp':
      n.n = pair(you, 'mp')[0] + more;
      break;
    case 'item':
      n.key = str(need, 'item');
      n.n = num(get(get(u.me, 'inventory'), n.key)) + more;
      break;
    case 'level':
      n.n = num(get(need, 'level'));
      break;
    case 'party':
      n.n = num(get(need, 'size'));
      break;
    case 'wait':
      n.n = Math.max(1, Math.ceil(num(get(need, 'seconds')) / pl.waitTurnSeconds));
      break;
    case 'flag':
    case 'room':
    case 'station':
    case 'monster':
    case 'resource':
    case 'quest_done':
    case 'quest_active':
      n.key = str(need, NEED_KEY[kind]!);
      break;
    case 'out_of_combat':
    case 'space':
      break;
    default:
      return null;
  }
  return n;
}

/** How many turns a pending need is kept: a wait its own turns, gold and levels (long aims) goalTurns, the rest needTurns. */
function life(kit: Kit, n: Pending): number {
  if (n.kind === 'wait') return Math.trunc(n.n);
  return n.kind === 'gold' || n.kind === 'level' ? kit.config.planner.goalTurns : kit.config.planner.needTurns;
}

/**
 * README 10.9: each pending need ages a turn and is dropped past its life or when its action succeeds (on the same
 * target); a refusal adds its needs, replacing one of the same kind, key and action; over planner.needsMax the oldest
 * short need is dropped. Also the quests on offer from quest_list.
 */
function trackNeeds(kit: Kit, m: Memory, u: Update): void {
  const pl = kit.config.planner;
  let kept: Pending[] = [];
  for (const old of m.needs) {
    const n = { ...old, age: old.age + 1 };
    const done = u.ok && u.action === n.action && (n.param === '' || str(u.params, n.param) === n.value);
    if (n.age <= life(kit, n) && !done) kept.push(n);
  }
  if (!u.ok) {
    for (const x of arr(u.need)) {
      const n = pendingOf(kit, x, u);
      if (!n) continue;
      kept = [...kept.filter((o) => !(o.kind === n.kind && o.key === n.key && o.action === n.action)), n];
    }
  }
  // Over needsMax, the oldest short need goes first: gold and levels are long aims.
  while (kept.length > pl.needsMax) {
    const i = kept.findIndex((n) => life(kit, n) < pl.goalTurns);
    kept.splice(i < 0 ? 0 : i, 1);
  }
  m.needs = kept;
  if (!u.ok) return;
  if (u.action === 'quest_list') {
    const qs = get(u.data, 'quests');
    const daily: Daily[] = arr(get(qs, 'daily'))
      .filter((d) => !isTrue(get(d, 'done')))
      .map((d) => ({ id: str(d, 'id'), giver: str(d, 'giver') }));
    const offers: Offers = { room: str(roomOf(u.after), 'id'), here: strList(get(qs, 'here')), daily };
    m.offers = offers;
  } else if (u.action === 'quest_accept' && m.offers) {
    const id = str(u.params, 'quest');
    m.offers = { ...m.offers, here: m.offers.here.filter((q) => q !== id), daily: m.offers.daily.filter((d) => d.id !== id) };
  }
}

// ── Speech refusals (README 10.3) ──────────────────────────────────────────────────────────────────────────────────

/** Too close: equal word lists, or a Jaccard index of the word sets at or above speech.similar. */
export function similar(kit: Kit, a: string, b: string): boolean {
  const wa = words(a);
  const wb = words(b);
  if (wa.join(' ') === wb.join(' ')) return true;
  const sa = new Set(wa);
  const sb = new Set(wb);
  let inter = 0;
  let union = sb.size;
  for (const w of sa) {
    if (sb.has(w)) inter++;
    else union++;
  }
  if (union === 0) return true;
  return inter / union >= kit.config.speech.similar;
}

/**
 * Opens alike: both have at least speech.opener words and their first speech.opener words are equal. A small model
 * repeats one catchphrase at the start of every line, which `similar` misses when the rest differs.
 */
export function sameOpener(kit: Kit, a: string, b: string): boolean {
  const n = kit.config.speech.opener;
  const wa = words(a);
  const wb = words(b);
  if (n <= 0 || wa.length < n || wb.length < n) return false;
  return wa.slice(0, n).join(' ') === wb.slice(0, n).join(' ');
}

/** The refusal of an utterance too close to, or opening like, a recent line or a tone example; else "". */
export function tooSimilar(kit: Kit, d: Decision, said: string[]): string {
  if (!kit.config.speech.actions.includes(d.action)) return '';
  const t = str(d.params, 'text');
  if (said.some((s) => similar(kit, t, s))) return 'params.text: too close to something you said recently; say something new';
  if (said.some((s) => sameOpener(kit, t, s))) return 'params.text: starts like something you said recently; open with different words';
  return '';
}
