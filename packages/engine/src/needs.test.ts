import type { Need } from '@ajwf/shared';
import { describe, expect, it } from 'vitest';
import { restCost } from './actions/npc';
import { makeKit, type Kit } from './testkit';
import type { AgentState } from './types';

/** The `need` of a refusal (undefined on success or when nothing the agent does would help). */
function need(k: Kit, a: AgentState, action: string, params?: Record<string, unknown>): Need[] | undefined {
  const { result } = k.act(a, action, params);
  if (result.ok) throw new Error(`${action} was not refused`);
  return result.error.need;
}

describe('a refusal says, as data, what the agent lacks', () => {
  it('rest: the tavern away from it, the shortfall of gold in it', () => {
    const k = makeKit();
    const a = k.add('Broke', 'rogue', { room: 'village.square' });
    expect(need(k, a, 'rest')).toEqual([{ kind: 'flag', flag: 'tavern' }]);
    k.place(a, 'village.tavern');
    a.gold = 3;
    a.hp = 1;
    expect(need(k, a, 'rest')).toEqual([{ kind: 'gold', more: restCost(a) - 3 }]);
  });

  it('craft: the station away from it, then each input it lacks with the shortfall', () => {
    const k = makeKit();
    const a = k.add('Brew', 'mage', { room: 'village.alchemist', level: 5 });
    k.ok(a, 'choose_profession', { profession: 'alchemist' });
    k.place(a, 'village.smithy');
    expect(need(k, a, 'craft', { recipe: 'brew_minor_potion' })).toEqual([{ kind: 'station', station: 'alchemy' }]);
    k.place(a, 'village.alchemist');
    a.inv = { green_herb: 1 };
    expect(need(k, a, 'craft', { recipe: 'brew_minor_potion' })).toEqual([
      { kind: 'item', item: 'green_herb', more: 1 },
      { kind: 'item', item: 'flask', more: 1 },
    ]);
  });

  it('a monster or a resource that is not here: where to find it, only for one the content knows', () => {
    const k = makeKit();
    const a = k.add('Hunter', 'warrior', { room: 'village.square' });
    expect(need(k, a, 'attack', { target: 'slime' })).toEqual([{ kind: 'monster', monster: 'slime' }]);
    expect(need(k, a, 'attack', { target: 'no_such_beast' })).toBeUndefined();
    expect(need(k, a, 'gather', { resource: 'green_herb' })).toEqual([{ kind: 'resource', item: 'green_herb' }]);
    expect(need(k, a, 'gather', { resource: 'moonbeams' })).toBeUndefined();
  });

  it('a skill without the MP: the shortfall', () => {
    const k = makeKit();
    const a = k.add('Spark', 'mage', { room: 'forest.edge' });
    a.mp = 2;
    expect(need(k, a, 'cast', { skill: 'firebolt', target: 'slime' })).toEqual([{ kind: 'mp', more: 4 }]);
  });

  it('a quest: accept it before turning it in, finish the one before it, reach its level', () => {
    const k = makeKit();
    const a = k.add('Rookie', 'cleric', { room: 'mines.entrance' });
    expect(need(k, a, 'quest_turn_in', { quest: 't19_into_the_dark' })).toEqual([{ kind: 'quest_active', quest: 't19_into_the_dark' }]);
    const refused = need(k, a, 'quest_accept', { quest: 't19_into_the_dark' });
    expect(refused).toHaveLength(1);
    expect(['level', 'quest_done']).toContain(refused![0]!.kind);
  });

  it('nothing for a refusal of what the agent sent: it should send something else, not fetch anything', () => {
    const k = makeKit();
    const a = k.add('Quiet', 'warrior', { room: 'village.square' });
    expect(need(k, a, 'say', { text: '   ' })).toBeUndefined();
    expect(need(k, a, 'move', { dir: 'up' })).toBeUndefined();
  });
});
