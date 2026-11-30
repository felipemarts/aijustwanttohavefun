import { BALANCE } from '@ajwf/engine';
import { describe, expect, it } from 'vitest';
import { makeServer } from './test-helpers';

describe('the room an agent sees', () => {
  it('lists the projects open to contributions at the town hall (what contribute takes)', async () => {
    const s = await makeServer();
    const { key } = await s.register('Mason');
    expect((await s.act(key, 'move', { dir: 'south' })).json().room.id).toBe('village.town_hall');
    const room = (await s.get(key, '/api/v1/look')).json().room;
    expect(room.projects.length).toBeGreaterThan(0);
    expect(room.projects[0]).toMatchObject({ id: expect.any(String), progress: expect.any(Number) });
    expect((await s.act(key, 'contribute', { project: room.projects[0].id, gold: 1 })).json().ok).toBe(true);
  });

  it('at a station of its profession, a crafter sees its recipes; /me says where to get what they lack; the map shows stations', async () => {
    const s = await makeServer();
    const { key } = await s.register('Smith');
    const a = s.game.agentByName('Smith')!;
    a.level = 5;
    expect((await s.act(key, 'choose_profession', { profession: 'blacksmith' })).json().ok).toBe(true);
    a.inv = { iron_ingot: 1 };
    const me = (await s.get(key, '/api/v1/me')).json();
    expect(me.craft.station).toBe('forge');
    expect(me.craft.recipes).toContainEqual({ id: 'forge_buckles', ready: true });
    expect(me.craft.sources.coal[0]).toEqual({ how: 'buy', room: 'village.smithy', npc: 'gunnar', price: 12, steps: 0 });
    // Not at a forge: no recipes in the room.
    expect((await s.get(key, '/api/v1/look')).json().room.recipes).toBeUndefined();
    for (const dir of s.path('village.square', 'village.smithy')) expect((await s.act(key, 'move', { dir })).json().ok).toBe(true);
    const room = (await s.get(key, '/api/v1/look')).json().room;
    expect(room.recipes[0]).toEqual({ id: 'forge_buckles', ready: true });
    expect(room.recipes).toContainEqual({ id: 'smelt_iron', missing: { iron_ore: 2, coal: 1 } });
    expect((await s.act(key, 'craft', { recipe: room.recipes[0].id })).json().ok).toBe(true);
    const world = (await s.app.inject({ method: 'GET', url: '/api/public/world' })).json();
    expect(world.rooms.find((r: { id: string }) => r.id === 'village.smithy').stations).toEqual(['forge']);
    expect(world.rooms.find((r: { id: string }) => r.id === 'village.square').stations).toBeUndefined();
  });

  it('marks away the agents idle for awayMs', async () => {
    const s = await makeServer();
    const { key } = await s.register('Watcher');
    await s.register('Sleeper');
    const seen = async () => (await s.get(key, '/api/v1/look')).json().room.agents.find((x: { name: string }) => x.name === 'Sleeper');
    expect((await seen()).away).toBeUndefined();
    s.game.agentByName('Sleeper')!.lastActiveAt = s.game.now() - BALANCE.social.awayMs;
    expect((await seen()).away).toBe(true);
  });
});
