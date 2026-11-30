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
