import { own, PROFESSIONS, ref } from '@ajwf/shared';
import { addItem, bump, canFit, gainXp, hasAll, removeItem } from '../agent';
import { BALANCE } from '../balance';
import { questEvent } from '../quests';
import { emit, fail, markRoom, msg, tell } from '../run';
import { peekResource, refreshResource, resourceRegrowsIn } from '../world';
import { NEED_SPACE, needItems, normId, oneOf, roomDef, typedRef, waitParams, type HandlerMap } from './util';

export const PROFESSION_LEVEL = 5;

export const workActions: HandlerMap = {
  gather(run, a, p) {
    const id = normId(p.resource);
    const node = peekResource(run.s, a.room, id, run.now);
    if (!node) {
      const here = roomDef(run, a).resources.map((r) => r.id);
      fail(
        'NOT_AVAILABLE_HERE',
        here.length ? 'resource_not_here' : 'nothing_to_gather',
        { resource: typedRef(run, 'item', p.resource, id), here: here.join(', ') },
        // Only a resource that grows somewhere: the need must lead to a room.
        [...run.c.rooms.values()].some((r) => r.resources.some((x) => x.id === id)) ? [{ kind: 'resource', item: id }] : undefined,
      );
    }
    // Content requires a positive regrowth rate, so an empty node always has a next unit coming.
    if (!(node.qty > 0)) {
      const wait = waitParams(resourceRegrowsIn(run.s, a.room, id, run.now) ?? 0);
      fail('NOT_AVAILABLE_HERE', 'resource_depleted', { item: ref.item(id), ...wait }, [{ kind: 'wait', seconds: wait.seconds }]);
    }
    if (!canFit(run.c, a, [{ item: id, qty: 1 }])) fail('INVENTORY_FULL', 'inventory_full', undefined, NEED_SPACE);
    refreshResource(run.s, a.room, id, run.now);
    own(run.s.rooms.get(a.room)!.resources, id)!.qty -= 1;
    markRoom(run.s, a.room);
    addItem(a, id, 1);
    bump(run, a, 'gathers');
    const xp = gainXp(run, a, BALANCE.xp.gatherBase + roomDef(run, a).level);
    tell(run, 'n.gather', { item: ref.item(id), left: node.qty - 1, xp });
    emit(run, 'gather', { room: a.room, actor: a.id, m: msg('ev.gather', { actor: a.name, item: ref.item(id) }), data: { item: id } });
    questEvent(run, a, 'gather', id);
  },

  choose_profession(run, a, p) {
    const prof = oneOf(p.profession, PROFESSIONS, 'choose_profession', 'profession');
    if (a.profession) fail('CONFLICT', 'profession_taken', { prof: ref.prof(a.profession) });
    if (a.level < PROFESSION_LEVEL) fail('LEVEL_REQUIRED', 'profession_level', { level: PROFESSION_LEVEL }, [{ kind: 'level', level: PROFESSION_LEVEL }]);
    a.profession = prof;
    tell(run, 'n.profession_chosen', { prof: ref.prof(prof) });
    emit(run, 'profession', { room: a.room, actor: a.id, vis: 'public', to: 'room', drama: 1, m: msg('ev.profession', { actor: a.name, prof: ref.prof(prof) }), data: { profession: prof } });
    questEvent(run, a, 'profession', prof);
  },

  craft(run, a, p) {
    const recipe = run.c.recipes.get(normId(p.recipe));
    if (!recipe) fail('TARGET_NOT_FOUND', 'recipe_unknown', { recipe: p.recipe });
    if (a.profession !== recipe.profession) fail('PROFESSION_REQUIRED', 'recipe_profession', { prof: ref.prof(recipe.profession), recipe: ref.recipe(recipe.id) });
    if (a.level < recipe.level) fail('LEVEL_REQUIRED', 'recipe_level', { recipe: ref.recipe(recipe.id), level: recipe.level }, [{ kind: 'level', level: recipe.level }]);
    if (!roomDef(run, a).stations.includes(recipe.station)) fail('NOT_AVAILABLE_HERE', 'no_station', { prof: ref.prof(recipe.profession) }, [{ kind: 'station', station: recipe.station }]);
    if (!hasAll(a, recipe.inputs)) {
      const short = needItems(a, recipe.inputs);
      fail('MISSING_ITEMS', 'recipe_inputs', { recipe: ref.recipe(recipe.id), missing: short.map((n) => `${n.item} x${n.more}`).join(', ') }, short);
    }
    if (!canFit(run.c, a, [recipe.output], recipe.inputs)) fail('INVENTORY_FULL', 'inventory_full', undefined, NEED_SPACE);
    for (const s of recipe.inputs) removeItem(a, s.item, s.qty);
    addItem(a, recipe.output.item, recipe.output.qty);
    bump(run, a, 'crafts');
    const xp = gainXp(run, a, BALANCE.xp.craftBase + recipe.level * BALANCE.xp.craftPerLevel);
    tell(run, 'n.craft', { item: ref.item(recipe.output.item), qty: recipe.output.qty, xp });
    emit(run, 'craft', { room: a.room, actor: a.id, m: msg('ev.craft', { actor: a.name, item: ref.item(recipe.output.item) }), data: { recipe: recipe.id, item: recipe.output.item } });
    questEvent(run, a, 'craft', recipe.id);
  },
};
