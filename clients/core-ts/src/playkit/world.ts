/** The world map (README 5.3, 10.1; Go: `world.go`, `ParseWorldMap` in `planner.go`). */
import { arr, get, members, num, parse, text, type JV } from './jv.ts';
import type { Kit } from './kit.ts';
import { str, strList } from './read.ts';
import type { World, WorldMap } from './types.ts';

/** README 5.3: an observation's room joins the world map; its monsters raise its danger (v2). */
export function observe(kit: Kit, w: World, obsv: JV): void {
  const room = get(obsv, 'room');
  const id = str(room, 'id');
  if (id === '') return;
  if (!w.danger.has(id)) w.danger.set(id, 0);
  const name = str(room, 'name');
  if (name !== '') w.names.set(id, name);
  if (w.rooms.has(id) || w.rooms.size < kit.lim('worldRooms')) {
    w.rooms.set(
      id,
      members(get(room, 'exits')).map(([k, v]) => [k, text(v)]),
    );
  }
  for (const n of arr(get(room, 'npcs'))) {
    const x = str(n, 'id');
    if (x !== '') w.npcs.set(x, id);
  }
  for (const m of arr(get(room, 'monsters'))) {
    const x = str(m, 'id');
    if (x === '') continue;
    w.monsters.set(x, id);
    const lvl = Math.trunc(num(get(m, 'lvl')));
    if (lvl > w.danger.get(id)!) w.danger.set(id, lvl);
  }
}

/**
 * README 10.1: GET /api/public/rooms/<id> joins the world map: its monsters raise the room's danger, monsters not
 * placed yet are placed there, its NPCs are placed there. The room is not marked visited.
 */
export function observeProbe(w: World, id: string, probe: JV): void {
  if (id === '') return;
  if (!w.danger.has(id)) w.danger.set(id, 0);
  for (const m of arr(get(probe, 'monsters'))) {
    const lvl = Math.trunc(num(get(m, 'lvl')));
    if (lvl > w.danger.get(id)!) w.danger.set(id, lvl);
    const n = str(m, 'id');
    if (n !== '' && !w.monsters.has(n)) w.monsters.set(n, id);
  }
  for (const n of arr(get(probe, 'npcs'))) {
    const s = text(n);
    if (s !== '') w.npcs.set(s, id);
  }
}

/** README 10.1: the rooms behind the current room's exits whose danger is not known yet, in exit order. */
export function toProbe(w: World, obsv: JV): string[] {
  const out: string[] = [];
  for (const [, v] of members(get(get(obsv, 'room'), 'exits'))) {
    const id = text(v);
    if (!w.danger.has(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

/** README 10.1: the body of GET /api/public/world (only `rooms` is read), rooms and exits in the order received. */
export function parseWorldMap(body: string | JV): WorldMap {
  const v = typeof body === 'string' ? parse(body) : body;
  const m: WorldMap = { order: [], rooms: new Map() };
  for (const r of arr(get(v, 'rooms'))) {
    const id = str(r, 'id');
    if (id === '') continue;
    m.order.push(id);
    m.rooms.set(id, { zone: str(r, 'zone'), flags: strList(get(r, 'flags')), exits: members(get(r, 'exits')).map(([k, x]) => [k, text(x)]), stations: strList(get(r, 'stations')) });
  }
  return m;
}

/** The shortest route through the rooms seen, as directions; [] when unknown or when from = to. */
export function worldPath(w: World, from: string, to: string): string[] {
  if (from === to) return [];
  const seen = new Set([from]);
  const queue: { room: string; dirs: string[] }[] = [{ room: from, dirs: [] }];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const [dir, room] of w.rooms.get(cur.room) ?? []) {
      if (seen.has(room)) continue;
      const dirs = [...cur.dirs, dir];
      if (room === to) return dirs;
      seen.add(room);
      queue.push({ room, dirs });
    }
  }
  return [];
}
