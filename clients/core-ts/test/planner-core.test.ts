/**
 * Playkit v2 as the core runs it (README 10.1, 10.7; Go: `internal/core/runner.go`): the public map and the probes,
 * the planner's `end`, the stuck reason, and the thought as the owner reads it.
 */
import { describe, expect, it } from 'vitest';
import type { RuntimeRequest } from '../src/ports.ts';
import { makeRig, newChar, scripted } from './helpers.ts';

const MIN = 60_000;

describe('playkit v2 in the core', () => {
  it('reads the public map once an hour and probes the rooms behind the exits, without a key', async () => {
    const rig = await makeRig();
    await rig.core.createCharacter(newChar());
    await rig.clock.advance(2 * MIN);
    const pub = rig.game.requests.filter((r) => r.path.startsWith('/api/public/'));
    expect(pub.filter((r) => r.path === '/api/public/world')).toHaveLength(1);
    const probed = pub.filter((r) => r.path.startsWith('/api/public/rooms/')).map((r) => decodeURIComponent(r.path.slice('/api/public/rooms/'.length)));
    expect(probed).toEqual(expect.arrayContaining(['village.tavern', 'hills.trail']));
    // A room whose danger is known is not read again.
    expect(new Set(probed).size).toBe(probed.length);
    expect(pub.every((r) => r.auth === null)).toBe(true);
    // The next session, within the hour, uses the cached map.
    await rig.clock.advance(16 * MIN);
    expect(rig.game.requests.filter((r) => r.path === '/api/public/world')).toHaveLength(1);
    await rig.core.close();
  });

  it('shows the thought without the character\'s own name, with room ids as room names', async () => {
    const base = scripted();
    const answer = (req: RuntimeRequest) => {
      const out = base(req);
      if (!(req.schema as { anyOf?: unknown } | undefined)?.anyOf) return out;
      return JSON.stringify({ ...(JSON.parse(out) as object), thought: "pip's plan: leave village.square soon" });
    };
    const rig = await makeRig({ answer });
    const c = await rig.core.createCharacter(newChar());
    await rig.clock.advance(5_000);
    const first = (await rig.core.log(c.id, { limit: 50 })).reverse().find((e) => e.kind === 'action')!;
    // The first action is talking to Olga, in the square.
    expect(first.action).toBe('talk');
    expect(first.thought).toBe('Plan: leave Mistvale Square soon');
    await rig.core.close();
  });

  it('reports `stuck` while the game keeps refusing, and clears it when the reason goes', async () => {
    const rig = await makeRig();
    for (const a of ['talk', 'move', 'attack', 'quest_list']) rig.game.refuse.set(a, 'INVALID');
    const c = await rig.core.createCharacter(newChar());
    await rig.clock.advance(20_000);
    const s = (await rig.core.state()).characters.find((x) => x.id === c.id)!;
    expect(s.stuck?.reason).toBe('refusals');
    expect(s.stuck?.since).toBeLessThanOrEqual(rig.clock.now());
    rig.game.refuse.clear();
    await rig.clock.advance(20 * MIN);
    expect((await rig.core.state()).characters.find((x) => x.id === c.id)!.stuck).toBeUndefined();
    await rig.core.close();
  });

  it('ends the session to recover when HP is low and nothing safe is left, and rests at least recoverWaitSeconds', async () => {
    const rig = await makeRig();
    const c = await rig.core.createCharacter({ ...newChar(), pace: 'active' });
    const agent = rig.game.agents.get('Pip')!;
    agent.talked = true;
    agent.hp = 20;
    // The tavern refuses its bed: the loop breaker rests `rest`, and with no other way to recover the session ends.
    rig.game.refuse.set('rest', 'NOT_NOW');
    await rig.clock.advance(20_000);
    const sent = rig.game.requests.filter((r) => r.path === '/api/v1/act').map((r) => (r.body as { action: string }).action);
    expect(sent).toEqual(['move', 'rest']);
    const log = await rig.core.log(c.id, { limit: 50 });
    expect(log.some((e) => /Session over \(resting to recover HP\)/.test(e.text))).toBe(true);
    const s = (await rig.core.state()).characters[0]!;
    // The active pace rests 60 s; recovering, 300 s (playkit `planner.recoverWaitSeconds`).
    expect(s.nextActionAt! - rig.clock.now()).toBeGreaterThan(4 * MIN);
    await rig.core.close();
  });
});
