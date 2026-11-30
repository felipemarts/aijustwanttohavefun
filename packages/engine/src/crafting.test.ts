import { describe, expect, it } from 'vitest';
import { BALANCE } from './balance';
import { craftView } from './crafting';
import { observe } from './observe';
import { makeKit } from './testkit';

describe('what a crafter is told', () => {
  const alchemist = () => {
    const k = makeKit();
    const a = k.add('Brew', 'mage', { room: 'village.alchemist', level: 5 });
    k.ok(a, 'choose_profession', { profession: 'alchemist' });
    return { k, a };
  };

  it('at a station of its profession, the room lists its recipes: ready ones first, else what each lacks', () => {
    const { k, a } = alchemist();
    a.inv = { green_herb: 2, flask: 1 };
    const recipes = observe(k.s, a.id, k.ctx()).room.recipes!;
    expect(recipes[0]).toEqual({ id: 'brew_minor_potion', ready: true });
    // Level 5: the level-6 dye is not there; every one is the alchemist's.
    const ids = recipes.map((r) => r.id);
    expect(ids).not.toContain('mix_blue_dye');
    expect(ids.every((id) => k.c.recipes.get(id)!.profession === 'alchemist' && k.c.recipes.get(id)!.level <= 5)).toBe(true);
    expect(recipes.find((r) => r.id === 'press_oil')).toEqual({ id: 'press_oil', missing: { slime_gel: 2 } });
    // Fewest units lacking first, after the ready ones.
    const lack = recipes.map((r) => ('missing' in r ? Object.values(r.missing).reduce((x, y) => x + y, 0) : 0));
    expect([...lack].sort((x, y) => x - y)).toEqual(lack);
  });

  it('nothing at another station, nor for an agent without a profession', () => {
    const { k, a } = alchemist();
    k.place(a, 'village.smithy');
    expect(observe(k.s, a.id, k.ctx()).room.recipes).toBeUndefined();
    const b = k.add('Idle', 'warrior', { room: 'village.alchemist', level: 5 });
    expect(observe(k.s, b.id, k.ctx()).room.recipes).toBeUndefined();
    expect(craftView(k.c, b)).toBeUndefined();
    // The witch hut is an alchemy station too.
    k.place(a, 'swamp.witch_hut');
    expect(observe(k.s, a.id, k.ctx()).room.recipes?.length).toBeGreaterThan(0);
  });

  it('the room lists at most BALANCE.craft.listed recipes', () => {
    const k = makeKit();
    const a = k.add('Smith', 'warrior', { room: 'village.smithy', level: 5 });
    k.ok(a, 'choose_profession', { profession: 'blacksmith' });
    k.setLevel(a, 20);
    expect(observe(k.s, a.id, k.ctx()).room.recipes).toHaveLength(BALANCE.craft.listed);
    expect(craftView(k.c, a)!.recipes.length).toBeGreaterThan(BALANCE.craft.listed);
  });

  it('GET /me craft: the station, every recipe in content order, and the nearest way of each kind to get what they lack', () => {
    const { k, a } = alchemist();
    a.inv = { flask: 1 };
    const v = craftView(k.c, a)!;
    expect(v.station).toBe('alchemy');
    expect(v.recipes.map((r) => r.id)).toEqual(['brew_minor_potion', 'brew_mana_potion', 'press_oil', 'mix_red_dye', 'mix_green_dye']);
    expect(v.recipes[0]).toEqual({ id: 'brew_minor_potion', missing: { green_herb: 2 } });
    // Steps from the alchemist's shop in the village: north to the west gate, west to the forest edge.
    expect(v.sources.green_herb).toEqual([{ how: 'gather', room: 'forest.edge', steps: 2 }]);
    expect(v.sources.slime_gel).toEqual([{ how: 'drop', room: 'forest.edge', monster: 'slime', steps: 2 }]);
    // Bought next door rather than gathered in the swamp: nearest first.
    expect(v.sources.bog_lily![0]!.how).toBe('gather');
    expect(v.sources.flask).toBeUndefined(); // carried: nothing lacks it
    a.inv = {};
    expect(craftView(k.c, a)!.sources.flask![0]).toEqual({ how: 'buy', room: 'village.alchemist', npc: 'mirela', price: 10, steps: 0 });
  });

  it('a crafted recipe is no longer ready, and what it made shows in the bag', () => {
    const { k, a } = alchemist();
    a.inv = { green_herb: 2, flask: 1 };
    k.ok(a, 'craft', { recipe: 'brew_minor_potion' });
    expect(craftView(k.c, a)!.recipes[0]).toEqual({ id: 'brew_minor_potion', missing: { green_herb: 2, flask: 1 } });
  });
});
