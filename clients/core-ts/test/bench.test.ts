/**
 * The situation bench's code expectations (clients/playkit/README.md section 11, `expect.code`), checked on the menu
 * the code builds, with no model: the same check as the Go core's `internal/bench` `CheckCode`. The situations are
 * read from clients/playkit/bench (no copy); the map is vectors/map.json and the schema document vectors/schema.json.
 */
import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Playkit, menuNames, turnInputFrom, type MenuAction, type Turn } from '../src/playkit/index.ts';
import { arr, get, members, parse, text, type JV } from '../src/playkit/jv.ts';

const dir = process.env.PLAYKIT_DIR ? pathToFileURL(`${resolvePath(process.env.PLAYKIT_DIR)}/`) : new URL('../../playkit/', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, dir), 'utf8');
const pk = new Playkit();
const doc = pk.parseSchemaDoc(read('vectors/schema.json'));
const worldMap = pk.parseWorldMap(read('vectors/map.json'));
const situations = arr(get(parse(read('bench/situations.json')), 'situations'));

const strings = (v: JV | undefined): string[] => arr(v).map((x) => text(x));
const enumOf = (a: MenuAction, name: string): string[] => strings(get(get(get(a.params, 'properties'), name), 'enum'));

/** The problems with the menu the code built (empty: pass). Go: `bench.CheckCode`. */
function checkCode(t: Turn, e: JV | undefined): string[] {
  const p: string[] = [];
  const mode = text(get(e, 'mode'));
  if (mode !== '' && t.mode !== mode) p.push(`mode "${t.mode}", want "${mode}"`);
  const end = text(get(e, 'end'));
  if (t.end !== end) p.push(`end "${t.end}", want "${end}"`);
  const ns = t.menu.actions.map((a) => a.name);
  const first = text(get(e, 'first'));
  const head = t.menu.actions[0];
  if (first !== '') {
    if (!head || head.name !== first) p.push(`first option [${ns.join(' ')}], want ${first}`);
    else {
      for (const [k, v] of members(get(e, 'firstParams'))) {
        const en = enumOf(head, k);
        if (en.length !== 1 || en[0] !== text(v)) p.push(`first option ${k}=[${en.join(' ')}], want ${text(v)}`);
      }
    }
  }
  if (head) for (const [k, v] of members(get(e, 'firstParamsNot'))) if (enumOf(head, k).includes(text(v))) p.push(`first option allows ${k}=${text(v)}`);
  for (const a of strings(get(e, 'has'))) if (!ns.includes(a)) p.push(`menu lacks ${a}`);
  for (const a of strings(get(e, 'lacks'))) if (ns.includes(a)) p.push(`menu has ${a}`);
  for (const a of t.menu.actions) {
    if (a.name !== 'move') continue;
    for (const d of strings(get(e, 'movesLack'))) if (enumOf(a, 'dir').includes(d)) p.push(`a move offers ${d}`);
  }
  return p;
}

describe('situation bench, code expectations', () => {
  it('has the recorded situations', () => {
    expect(situations.length).toBeGreaterThanOrEqual(30);
  });

  it.each(situations.map((s, i) => [text(get(s, 'id')), i] as const))('%s', (_id, i) => {
    const s = situations[i]!;
    const turn = pk.buildTurn(doc, { ...turnInputFrom(get(s, 'input')!), map: worldMap });
    expect(checkCode(turn, get(get(s, 'expect'), 'code')), `menu ${menuNames(turn.menu).join(' ')}`).toEqual([]);
  });
});
