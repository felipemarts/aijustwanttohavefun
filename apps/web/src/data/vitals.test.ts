import type { SpectatorEvent } from '@ajwf/shared';
import { describe, expect, it } from 'vitest';
import { loadStaticWorld } from '../test/fixtures';
import { MockSource } from './mock';
import { applyBatch, createState } from './reducers';
import { hpFromHit, latestAt, parseVitals, VITALS, VitalsTrack } from './vitals';

const body = (now: number, hp: number, extra: Record<string, unknown> = {}) => ({
  now,
  name: 'Pip',
  lvl: 3,
  hp: [hp, 80],
  mp: [12, 40],
  ap: [200, 240],
  xp: [30, 120],
  ...extra,
});
const sample = (now: number, hp: number, extra: Record<string, unknown> = {}) =>
  parseVitals(body(now, hp, extra))!;
const blow = (ts: number, hp: number, actor = 'Pip'): SpectatorEvent => ({
  id: String(ts),
  ts,
  type: 'monster_hit',
  room: 'forest.edge',
  actor,
  target: 'wolf',
  tk: 'mon',
  p: { dmg: 5, hp, max: 80 },
});

describe('parseVitals', () => {
  it('reads the route body: server time, level and the four pools', () => {
    expect(parseVitals(body(1000, 50))).toEqual({
      at: 1000,
      name: 'Pip',
      lvl: 3,
      hp: [50, 80],
      mp: [12, 40],
      ap: [200, 240],
      xp: [30, 120],
      fallen: false,
    });
    expect(parseVitals(body(1000, 0, { fallen: true }))?.fallen).toBe(true);
  });

  it('refuses anything malformed or out of range, and clamps a current above its max', () => {
    for (const bad of [
      null,
      'x',
      [],
      { ...body(1, 1), now: '1' },
      { ...body(1, 1), name: '' },
      { ...body(1, 1), name: 'x'.repeat(65) },
      { ...body(1, 1), hp: [1] },
      { ...body(1, 1), hp: [-1, 80] },
      { ...body(1, 1), mp: [1, 0] },
      { ...body(1, 1), xp: [1, Infinity] },
      { ...body(1, 1), ap: ['1', 2] },
      { ...body(1, 1), lvl: null },
    ])
      expect(parseVitals(bad), JSON.stringify(bad)).toBeNull();
    expect(parseVitals(body(1, 99))?.hp).toEqual([80, 80]);
  });

  it("takes the HP of a monster's blow on the right agent only", () => {
    expect(hpFromHit(blow(5, 40), 'Pip')).toEqual({ at: 5, hp: [40, 80] });
    expect(hpFromHit(blow(5, 40, 'Bo'), 'Pip')).toBeNull();
    expect(hpFromHit({ ...blow(5, 40), type: 'attack' }, 'Pip')).toBeNull();
    expect(hpFromHit({ ...blow(5, 40), p: { dmg: 5 } }, 'Pip')).toBeNull();
  });
});

describe('the delayed sample', () => {
  it('latestAt: the newest entry not after D, null when every entry is later', () => {
    const list = [{ at: 10 }, { at: 20 }, { at: 30 }];
    expect(latestAt(list, 5)).toBeNull();
    expect(latestAt(list, 10)).toBe(list[0]);
    expect(latestAt(list, 29)).toBe(list[1]);
    expect(latestAt(list, 1e9)).toBe(list[2]);
    expect(latestAt([], 10)).toBeNull();
  });

  it('never shows the future: samples polled ahead of the delayed screen wait for its clock', () => {
    const t = new VitalsTrack();
    // Polled in real time while the screen plays 30 s behind: the screen is at 100_000.
    t.add(sample(130_000, 70));
    t.add(sample(133_000, 20));
    expect(t.at('Pip', 100_000)).toBeNull();
    expect(t.at('Pip', 130_000)?.hp).toEqual([70, 80]);
    expect(t.at('Pip', 132_999)?.hp).toEqual([70, 80]);
    expect(t.at('Pip', 133_000)).toEqual({
      hp: [20, 80],
      mp: [12, 40],
      ap: [200, 240],
      xp: [30, 120],
      lvl: 3,
    });
    expect(t.at('Bo', 133_000)).toBeNull();
  });

  it('samples arriving out of order are kept by the time they describe; the same time replaces', () => {
    const t = new VitalsTrack();
    t.add(sample(2000, 60));
    t.add(sample(1000, 70));
    t.add(sample(2000, 55));
    expect(t.at('Pip', 1500)?.hp).toEqual([70, 80]);
    expect(t.at('Pip', 2500)?.hp).toEqual([55, 80]);
  });

  it("a monster's blow moves the HP bar between two samples, and only once the screen reaches it", () => {
    const t = new VitalsTrack();
    t.add(sample(1000, 70));
    t.hit(blow(1500, 61), 'Pip');
    expect(t.hit(blow(1600, 10, 'Bo'), 'Pip')).toBe(false);
    expect(t.at('Pip', 1400)?.hp).toEqual([70, 80]);
    expect(t.at('Pip', 1500)).toEqual({ hp: [61, 80], mp: [12, 40], ap: [200, 240], xp: [30, 120], lvl: 3 });
    // A newer sample wins over an older blow.
    t.add(sample(2000, 75));
    expect(t.at('Pip', 2000)?.hp).toEqual([75, 80]);
  });

  it('with only blows, only the HP bar; a fallen sample shows an empty bar', () => {
    const t = new VitalsTrack();
    t.hit(blow(1000, 33), 'Pip');
    expect(t.at('Pip', 1000)).toEqual({ hp: [33, 80], mp: null, ap: null, xp: null, lvl: null });
    t.add(sample(2000, 1, { fallen: true }));
    expect(t.at('Pip', 2000)?.hp).toEqual([0, 80]);
  });

  it('keeps a bounded history per agent and a bounded number of agents', () => {
    const t = new VitalsTrack();
    for (let i = 0; i < VITALS.maxPerAgent + 50; i++) t.add(sample(i * 1000, 50));
    // The oldest are dropped: past the window, nothing is old enough to show.
    expect(t.at('Pip', 10_000)).toBeNull();
    expect(t.at('Pip', 1e9)?.hp).toEqual([50, 80]);
    for (let i = 0; i < VITALS.maxAgents + 5; i++) t.add({ ...sample(1, 50), name: `A${i}` });
    expect(t.at('A0', 1)).toBeNull();
    expect(t.at(`A${VITALS.maxAgents + 4}`, 1)).not.toBeNull();
  });
});

describe("monster hits on the web's side", () => {
  it('are map effects: in the changes, never in the room log', () => {
    const s = createState();
    const ch = applyBatch(s, { t: 'batch', topic: 'room:forest.edge', now: 10, events: [blow(10, 40)] }, 0);
    expect(ch.events.map((e) => e.type)).toEqual(['monster_hit']);
    expect(ch.events[0]!.p).toEqual({ dmg: 5, hp: 40, max: 80 });
    expect(s.roomLogs.get('forest.edge') ?? []).toEqual([]);
  });

  it('the mock emits them and serves plausible vitals for every agent', async () => {
    const source = new MockSource(loadStaticWorld(), { seed: 42, agents: 60, autoTick: false });
    const events: SpectatorEvent[] = [];
    source.connect({
      message: (m) => events.push(...((m as { events?: SpectatorEvent[] }).events ?? [])),
      status: () => {},
    });
    source.setTopics(['world', ...source.rooms.map((r) => `room:${r.id}`).slice(0, 15)]);
    for (let i = 0; i < 4 * 240; i++) source.tick(250);
    const hits = events.filter((e) => e.type === 'monster_hit');
    expect(hits.length).toBeGreaterThan(0);
    for (const h of hits) {
      expect(h).toMatchObject({
        tk: 'mon',
        p: { dmg: expect.any(Number), hp: expect.any(Number), max: expect.any(Number) },
      });
      expect(h.k).toBeUndefined();
    }
    for (const name of source.agentNames().slice(0, 10)) {
      const v = parseVitals(await source.getJson(`/api/public/agents/${encodeURIComponent(name)}/vitals`));
      expect(v, name).not.toBeNull();
      expect(v!.hp[0]).toBeLessThanOrEqual(v!.hp[1]);
      expect(v!.xp[0]).toBeLessThan(v!.xp[1]);
    }
    // The profile route is still the profile.
    const profile = (await source.getJson(
      `/api/public/agents/${encodeURIComponent(source.agentNames()[0]!)}`,
    )) as Record<string, unknown>;
    expect(profile).not.toHaveProperty('hp');
  });
});
