/**
 * The playkit's shapes to and from JSON values: how the vectors' inputs are read (with Go's `encoding/json` rules:
 * absent means zero) and how memory is stored (Go's marshal rules: empty `world` maps, `told` and the other v2 lists, and a null `addressed`, are left out).
 */
import { arr, get, isObj, isTrue, members, num, obj, parse, text, write, type JObj, type JV } from './jv.ts';
import { emptyMind, emptyWorld, type Addressed, type Character, type ChatInput, type ChatLine, type GameErr, type Last, type Mem, type Memory, type Mind, type Offers, type Pending, type Recent, type TurnInput, type World, type WorldMap } from './types.ts';

export function characterFrom(v: JV | undefined): Character {
  return {
    name: text(get(v, 'name')),
    class: text(get(v, 'class')),
    language: text(get(v, 'language')),
    persona: text(get(v, 'persona')),
    wish: text(get(v, 'wish')),
    allowPvp: isTrue(get(v, 'allowPvp')),
  };
}

function gameErrFrom(v: JV | undefined): GameErr | undefined {
  if (!isObj(v)) return undefined;
  const hint = text(get(v, 'hint'));
  return { code: text(get(v, 'code')), message: text(get(v, 'message')), ...(hint ? { hint } : {}) };
}

export function lastFrom(v: JV | undefined): Last | null {
  if (!isObj(v)) return null;
  const data = get(v, 'data');
  const error = gameErrFrom(get(v, 'error'));
  return {
    action: text(get(v, 'action')),
    params: get(v, 'params') ?? null,
    ok: isTrue(get(v, 'ok')),
    narration: text(get(v, 'narration')),
    ...(data !== undefined && data !== null ? { data } : {}),
    ...(error ? { error } : {}),
  };
}

export function recentFrom(v: JV | undefined): Recent {
  return { action: text(get(v, 'action')), params: get(v, 'params') ?? null, ok: isTrue(get(v, 'ok')), text: text(get(v, 'text')) };
}

export function chatLinesFrom(v: JV | undefined): ChatLine[] {
  return arr(v).map((c) => ({ from: text(get(c, 'from')), kind: text(get(c, 'kind')), text: text(get(c, 'text')) }));
}

export function worldFrom(v: JV | undefined): World {
  const w = emptyWorld();
  for (const [id, exits] of members(get(v, 'rooms'))) w.rooms.set(id, arr(exits).map((e) => [text(arr(e)[0]), text(arr(e)[1])] as [string, string]));
  for (const [k, x] of members(get(v, 'npcs'))) w.npcs.set(k, text(x));
  for (const [k, x] of members(get(v, 'monsters'))) w.monsters.set(k, text(x));
  for (const [k, x] of members(get(v, 'danger'))) w.danger.set(k, Math.trunc(num(x)));
  for (const [k, x] of members(get(v, 'names'))) w.names.set(k, text(x));
  return w;
}

export function memoryFrom(v: JV | undefined): Memory {
  return {
    notes: arr(get(v, 'notes')).map((n) => text(n)),
    recent: arr(get(v, 'recent')).map(recentFrom),
    chat: chatLinesFrom(get(v, 'chat')),
    noteWait: Math.trunc(num(get(v, 'noteWait'))),
    world: worldFrom(get(v, 'world')),
    told: arr(get(v, 'told')).map((t) => ({ quest: text(get(t, 'quest')), text: text(get(t, 'text')) })),
    visits: arr(get(v, 'visits')).map((x) => text(x)),
    deaths: arr(get(v, 'deaths')).map((d) => ({ room: text(get(d, 'room')), level: Math.trunc(num(get(d, 'level'))), cause: text(get(d, 'cause')) })),
    said: arr(get(v, 'said')).map((x) => text(x)),
    speech: { unanswered: Math.trunc(num(get(get(v, 'speech'), 'unanswered'))), quiet: Math.trunc(num(get(get(v, 'speech'), 'quiet'))) },
    addressed: addressedFrom(get(v, 'addressed')),
    outcomes: arr(get(v, 'outcomes')).map((x) => isTrue(x)),
    noProgress: Math.trunc(num(get(v, 'noProgress'))),
    lost: Math.trunc(num(get(v, 'lost'))),
    blocked: arr(get(v, 'blocked')).map((b) => ({ room: text(get(b, 'room')), dir: text(get(b, 'dir')), age: Math.trunc(num(get(b, 'age'))) })),
    needs: arr(get(v, 'needs')).map(pendingFrom),
    offers: offersFrom(get(v, 'offers')),
    mind: mindFrom(get(v, 'mind')),
  };
}

const texts = (v: JV | undefined): string[] => arr(v).map((x) => text(x));

function memFrom(v: JV): Mem {
  return { id: text(get(v, 'id')), text: text(get(v, 'text')), about: texts(get(v, 'about')), turn: Math.trunc(num(get(v, 'turn'))) };
}

function mindFrom(v: JV | undefined): Mind | null {
  if (!isObj(v)) return null;
  const d = emptyMind();
  const s = get(v, 'self');
  const g = get(v, 'goal');
  d.memories = arr(get(v, 'memories')).map(memFrom);
  d.lessons = arr(get(v, 'lessons')).map(memFrom);
  d.self = { mood: text(get(s, 'mood')), traits: texts(get(s, 'traits')), likes: texts(get(s, 'likes')), dislikes: texts(get(s, 'dislikes')), style: text(get(s, 'style')) };
  d.story = text(get(v, 'story'));
  d.goal = isObj(g) ? { id: text(get(g, 'id')), label: text(get(g, 'label')), why: text(get(g, 'why')), age: Math.trunc(num(get(g, 'age'))), moves: Math.trunc(num(get(g, 'moves'))) } : null;
  d.marks = texts(get(v, 'marks'));
  d.next = Math.trunc(num(get(v, 'next')));
  d.since = Math.trunc(num(get(v, 'since')));
  d.turn = Math.trunc(num(get(v, 'turn')));
  return d;
}

function memTo(x: Mem): JObj {
  const out = obj(['id', x.id], ['text', x.text]);
  if (x.about.length) out.set('about', [...x.about]);
  out.set('turn', x.turn);
  return out;
}

/** The mind as Go marshals it: empty lists and texts and a null goal left out; self, next, since and turn always. */
export function mindTo(d: Mind): JObj {
  const out = obj();
  if (d.memories.length) out.set('memories', d.memories.map(memTo));
  if (d.lessons.length) out.set('lessons', d.lessons.map(memTo));
  const s = obj();
  if (d.self.mood) s.set('mood', d.self.mood);
  if (d.self.traits.length) s.set('traits', [...d.self.traits]);
  if (d.self.likes.length) s.set('likes', [...d.self.likes]);
  if (d.self.dislikes.length) s.set('dislikes', [...d.self.dislikes]);
  if (d.self.style) s.set('style', d.self.style);
  out.set('self', s);
  if (d.story) out.set('story', d.story);
  if (d.goal) {
    const g = obj(['id', d.goal.id], ['label', d.goal.label]);
    if (d.goal.why) g.set('why', d.goal.why);
    g.set('age', d.goal.age);
    if (d.goal.moves) g.set('moves', d.goal.moves);
    out.set('goal', g);
  }
  if (d.marks.length) out.set('marks', [...d.marks]);
  out.set('next', d.next);
  out.set('since', d.since);
  out.set('turn', d.turn);
  return out;
}

function pendingFrom(v: JV): Pending {
  return { kind: text(get(v, 'kind')), key: text(get(v, 'key')), n: num(get(v, 'n')), action: text(get(v, 'action')), param: text(get(v, 'param')), value: text(get(v, 'value')), age: Math.trunc(num(get(v, 'age'))) };
}

function offersFrom(v: JV | undefined): Offers | null {
  if (!isObj(v)) return null;
  return { room: text(get(v, 'room')), here: arr(get(v, 'here')).map((x) => text(x)), daily: arr(get(v, 'daily')).map((d) => ({ id: text(get(d, 'id')), giver: text(get(d, 'giver')) })) };
}

/** A pending need as Go marshals it: `key`, `n`, `param` and `value` left out when empty. */
function pendingTo(n: Pending): JObj {
  const out = obj(['kind', n.kind]);
  if (n.key) out.set('key', n.key);
  if (n.n) out.set('n', n.n);
  out.set('action', n.action);
  if (n.param) out.set('param', n.param);
  if (n.value) out.set('value', n.value);
  out.set('age', n.age);
  return out;
}

function offersTo(o: Offers): JObj {
  const out = obj(['room', o.room]);
  if (o.here.length) out.set('here', [...o.here]);
  if (o.daily.length) out.set('daily', o.daily.map((d) => obj(['id', d.id], ['giver', d.giver])));
  return out;
}

function addressedFrom(v: JV | undefined): Addressed | null {
  if (!isObj(v)) return null;
  return { from: text(get(v, 'from')), kind: text(get(v, 'kind')), text: text(get(v, 'text')), age: Math.trunc(num(get(v, 'age'))) };
}

/** A `WorldMap` as stored (Go's JSON of it: `order`, and `rooms` by id with zone, flags, exit pairs and stations). */
export function worldMapFrom(v: JV | undefined): WorldMap | null {
  if (!isObj(v)) return null;
  const m: WorldMap = { order: arr(get(v, 'order')).map((x) => text(x)), rooms: new Map() };
  for (const [id, r] of members(get(v, 'rooms'))) {
    m.rooms.set(id, { zone: text(get(r, 'zone')), flags: arr(get(r, 'flags')).map((x) => text(x)), exits: arr(get(r, 'exits')).map((e) => [text(arr(e)[0]), text(arr(e)[1])] as [string, string]), stations: arr(get(r, 'stations')).map((x) => text(x)) });
  }
  return m;
}

export function worldTo(w: World): JObj {
  const out = obj();
  if (w.rooms.size) out.set('rooms', new Map([...w.rooms.entries()].map(([id, exits]) => [id, exits.map(([d, r]) => [d, r])])));
  if (w.npcs.size) out.set('npcs', new Map([...w.npcs.entries()]));
  if (w.monsters.size) out.set('monsters', new Map([...w.monsters.entries()]));
  if (w.danger.size) out.set('danger', new Map([...w.danger.entries()]));
  if (w.names.size) out.set('names', new Map([...w.names.entries()]));
  return out;
}

const recentTo = (r: Recent): JObj => obj(['action', r.action], ['params', r.params], ['ok', r.ok], ['text', r.text]);

export function memoryTo(m: Memory): JObj {
  const out = obj(
    ['notes', [...m.notes]],
    ['recent', m.recent.map(recentTo)],
    ['chat', m.chat.map((c) => obj(['from', c.from], ['kind', c.kind], ['text', c.text]))],
    ['noteWait', m.noteWait],
    ['world', worldTo(m.world)],
  );
  if (m.told.length) out.set('told', m.told.map((t) => obj(['quest', t.quest], ['text', t.text])));
  if (m.visits.length) out.set('visits', [...m.visits]);
  if (m.deaths.length) out.set('deaths', m.deaths.map((d) => obj(['room', d.room], ['level', d.level], ['cause', d.cause])));
  if (m.said.length) out.set('said', [...m.said]);
  out.set('speech', obj(['unanswered', m.speech.unanswered], ['quiet', m.speech.quiet]));
  if (m.addressed) out.set('addressed', obj(['from', m.addressed.from], ['kind', m.addressed.kind], ['text', m.addressed.text], ['age', m.addressed.age]));
  if (m.outcomes.length) out.set('outcomes', [...m.outcomes]);
  out.set('noProgress', m.noProgress);
  out.set('lost', m.lost);
  if (m.blocked.length) out.set('blocked', m.blocked.map((b) => obj(['room', b.room], ['dir', b.dir], ['age', b.age])));
  if (m.needs.length) out.set('needs', m.needs.map(pendingTo));
  if (m.offers) out.set('offers', offersTo(m.offers));
  if (m.mind) out.set('mind', mindTo(m.mind));
  return out;
}

export const memoryToText = (m: Memory): string => write(memoryTo(m));
export const memoryFromText = (s: string | undefined): Memory => memoryFrom(s ? parse(s) : null);

export function turnInputFrom(v: JV): TurnInput {
  return {
    character: characterFrom(get(v, 'character')),
    observation: get(v, 'observation') ?? null,
    me: get(v, 'me') ?? null,
    last: lastFrom(get(v, 'last')),
    events: arr(get(v, 'events')).map((e) => text(e)),
    memory: memoryFrom(get(v, 'memory')),
    command: text(get(v, 'command')),
    map: worldMapFrom(get(v, 'map')),
  };
}

export function chatInputFrom(v: JV): ChatInput {
  return {
    character: characterFrom(get(v, 'character')),
    observation: get(v, 'observation') ?? null,
    me: get(v, 'me') ?? null,
    memory: memoryFrom(get(v, 'memory')),
    history: arr(get(v, 'history')).map((h) => ({ from: text(get(h, 'from')) === 'character' ? ('character' as const) : ('owner' as const), text: text(get(h, 'text')) })),
    text: text(get(v, 'text')),
  };
}

