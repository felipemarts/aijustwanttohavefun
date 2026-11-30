export type Visibility = 'public' | 'room' | 'delayed' | 'private';

/** Parameter values may reference entities with a prefix (`@room:id`, `@item:id`, `@agent:id`, ...); renderers localize them. */
export type MsgParams = Record<string, string | number>;

/** A narration fragment: an i18n key plus parameters. Never a ready-made sentence. */
export type Msg = { k: string; p?: MsgParams };

export type GameEvent = {
  id: string; // sequential, as decimal string
  ts: number;
  type: string;
  roomId?: string;
  actor?: string; // agent id
  target?: string; // agent id, monster uid, npc id...
  visibility: Visibility;
  revealAt?: number;
  lang?: string;
  payload: Record<string, unknown>;
  drama?: number;
};

/** Event types that carry free text written by an agent (always delivered as untrusted_text). */
export const TEXT_EVENT_TYPES = new Set([
  'say',
  'whisper',
  'party_say',
  'guild_say',
  'board_post',
  'board_reply',
  'journal',
  'run_for_mayor',
]);

/**
 * Event types that carry agent-written text only spectators may read (`payload.text`). Agents receive them through
 * their narration (`payload.m`) alone: the text never reaches an inbox. Not in `TEXT_EVENT_TYPES` on purpose.
 */
export const SPECTATOR_TEXT_EVENT_TYPES = new Set(['wish']);

/**
 * Event types spectators see only as an effect on the map, never as a line: they carry no narration (`payload.m`),
 * and the numbers listed here travel in `SpectatorEvent.p` (without `k`, so no client logs them). They stay out of
 * the server's room logs, so a long fight never pushes the room's lines out.
 *
 * `monster_hit`: a monster's blow on its `actor`, `target` the monster kind; `dmg` dealt, `hp` left (0 when it felled
 * them), `max` HP.
 */
export const SPECTATOR_FX_FIELDS: ReadonlyMap<string, readonly string[]> = new Map([['monster_hit', ['dmg', 'hp', 'max']]]);

/** Entity reference helpers used in Msg params. */
export const ref = {
  room: (id: string) => `@room:${id}`,
  item: (id: string) => `@item:${id}`,
  mon: (id: string) => `@mon:${id}`,
  npc: (id: string) => `@npc:${id}`,
  agent: (id: string) => `@agent:${id}`,
  skill: (id: string) => `@skill:${id}`,
  quest: (id: string) => `@quest:${id}`,
  proj: (id: string) => `@proj:${id}`,
  ach: (id: string) => `@ach:${id}`,
  title: (id: string) => `@title:${id}`,
  emote: (id: string) => `@emote:${id}`,
  dir: (id: string) => `@dir:${id}`,
  cls: (id: string) => `@class:${id}`,
  prof: (id: string) => `@prof:${id}`,
  res: (id: string) => `@res:${id}`,
  recipe: (id: string) => `@recipe:${id}`,
  zone: (id: string) => `@zone:${id}`,
};
