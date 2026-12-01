/** The playkit's data shapes (README 1; Go: the types of `internal/playkit/prompt.go`, `memory.go`, `world.go`). */
import type { JV } from './jv.ts';
import type { Menu } from './schema.ts';

/** The part of a character that enters prompts. Never a key or a URL. */
export type Character = { name: string; class: string; language: string; persona: string; wish: string; allowPvp: boolean };

/** A refusal (`ok: false`) from POST /act. */
export type GameErr = { code: string; message: string; hint?: string };

/** The outcome of the previous action this session, or the session's opening /look (action "look"). */
export type Last = { action: string; params: JV; ok: boolean; narration?: string; data?: JV; error?: GameErr };

/** One message written by another player's agent, in the rolling chat buffer. */
export type ChatLine = { from: string; kind: string; text: string };

/** One of the character's last actions and how it went. */
export type Recent = { action: string; params: JV; ok: boolean; text: string };

export type QuestTold = { quest: string; text: string };

/**
 * What the character has seen of the map (README 5.3): each room's exits in the order listed, where each NPC and
 * monster kind was last seen, and (v2) the highest monster level seen or probed in each room.
 */
/** `names`: each visited room's name as the game gave it, in the character's language. */
export type World = { rooms: Map<string, [string, string][]>; npcs: Map<string, string>; monsters: Map<string, string>; danger: Map<string, number>; names: Map<string, string> };

/** An exit the game refused at a gate; `age` counts the turns since (README 10.4). */
export type Blocked = { room: string; dir: string; age: number };

/** GET /api/public/world as the planner reads it (README 10.1): rooms in the order received, exits in order. */
export type WorldMap = { order: string[]; rooms: Map<string, MapRoom> };
export type MapRoom = { zone: string; flags: string[]; exits: [string, string][]; stations: string[] };

/** Where and why the character fell. */
export type Death = { room: string; level: number; cause: string };

/** A line another agent addressed to the character, waiting for a reply. */
export type Addressed = { from: string; kind: string; text: string; age: number };

/** The character's talk: utterances since another agent last spoke, turns since it last spoke. */
export type Speech = { unanswered: number; quiet: number };

export type Memory = {
  notes: string[];
  recent: Recent[];
  chat: ChatLine[];
  /** Turns left before a new note is accepted. */
  noteWait: number;
  world: World;
  /** What the game said when each quest was accepted, newest last. */
  told: QuestTold[];
  /** v2: recent rooms (newest last), deaths, the last utterances, talk counters, who addressed the character. */
  visits: string[];
  deaths: Death[];
  said: string[];
  speech: Speech;
  addressed: Addressed | null;
  /** v2 stuck counters (README 10.7): outcomes of the newest turns, turns without progress, turns the planner was lost. */
  outcomes: boolean[];
  noProgress: number;
  lost: number;
  /** Exits refused at a gate, kept off routes for planner.blockedTurns (README 10.4). */
  blocked: Blocked[];
  /** README 10.9: what the game said refused actions lack, until met; the quests on offer (quest_list). */
  needs: Pending[];
  offers: Offers | null;
  /** README 10.10: memories, lessons, self, story and goal, shaped by the character in reflection turns. */
  mind: Mind | null;
};

/**
 * README 10.10, the mind. `marks`: what happened since the last reflection; `next`: the number of the next memory id;
 * `since`: turns since the last reflection; `turn`: turns lived (a memory's age).
 */
export type Mind = { memories: Mem[]; lessons: Mem[]; self: Self; story: string; goal: MindGoal | null; marks: string[]; next: number; since: number; turn: number };

/** One memory or lesson: `about` holds the names, places and quests it is about (how it is recalled). */
export type Mem = { id: string; text: string; about: string[]; turn: number };

/** The part of the personality the character edits itself. */
export type Self = { mood: string; traits: string[]; likes: string[]; dislikes: string[]; style: string };

/** The goal the character chose (`quest:<id>`, `level:<n>`, `act:<action>`, `craft`, `project`, `friend:<agent>`, `explore`). */
export type MindGoal = { id: string; label: string; why: string; age: number; moves: number };

/** A goal the reflection may choose. */
export type GoalChoice = { id: string; label: string };

export function emptyMind(): Mind {
  return { memories: [], lessons: [], self: { mood: '', traits: [], likes: [], dislikes: [], style: '' }, story: '', goal: null, marks: [], next: 0, since: 0, turn: 0 };
}

/**
 * A need the game named when it refused an action (README 10.9). `n` is absolute (gold or MP to hold, items to carry,
 * the level, the party size) or, for a wait, the turns to wait. `param` and `value`: the refused action's main param
 * (planner.needParams) and the value it had, so only that target waits ("" when the action has none).
 */
export type Pending = { kind: string; key: string; n: number; action: string; param: string; value: string; age: number };

/** The quests on offer where the character last listed them (quest_list data): the room's, and the day's not done. */
export type Offers = { room: string; here: string[]; daily: Daily[] };

/** One of the day's quests and who gives it. */
export type Daily = { id: string; giver: string };

export type TurnInput = {
  character: Character;
  observation: JV;
  me: JV;
  last: Last | null;
  /** Texts of the game messages received with the last response. */
  events: string[];
  memory: Memory;
  /** The owner's current wish for the next turns, or "". */
  command: string;
  /** v2: GET /api/public/world of the character's server, or null (routes then use only the rooms seen). */
  map: WorldMap | null;
};

export type Message = { role: 'system' | 'user' | 'assistant'; content: string };

/**
 * A built turn: the messages and the menu with its decision schema; v2 adds the planner's mode, `end` (when set the
 * session ends instead: "recover" or "none") and `lost` (no way to what the quests need).
 */
export type Turn = { messages: Message[]; menu: Menu; mode: string; end: string; lost: boolean };

/** What happened in a turn, for `track` (README 10.4): the merged observations before and after the action. */
/**
 * `code`: the game's error code when the action was refused; `need`: its error.need (README 10.9); `data`: the
 * response's data when the action succeeded; `me`: GET /me as last read (item counts for needs). `goal`, `goalLabel`
 * (README 10.10): the goal the chosen option stood for (`goalOf`), absent for none.
 */
export type Update = { before: JV; after: JV; action: string; params: JV; ok: boolean; chat: ChatLine[]; self: string; lost: boolean; code?: string; need?: JV; data?: JV; me?: JV; goal?: string; goalLabel?: string };

export type Decision = { thought: string; action: string; params: JV; note: string };

export type Resolution = { decision: Decision | null; source: 'first' | 'retry' | 'fallback' | 'none'; firstProblem?: string; retryProblem?: string };

export type ChatInput = {
  character: Character;
  observation: JV;
  me: JV;
  memory: Memory;
  /** Earlier messages of this conversation, oldest first. */
  history: { from: 'owner' | 'character'; text: string }[];
  text: string;
};

export function emptyWorld(): World {
  return { rooms: new Map(), npcs: new Map(), monsters: new Map(), danger: new Map(), names: new Map() };
}

export function emptyMemory(): Memory {
  return { notes: [], recent: [], chat: [], noteWait: 0, world: emptyWorld(), told: [], visits: [], deaths: [], said: [], speech: { unanswered: 0, quiet: 0 }, addressed: null, outcomes: [], noProgress: 0, lost: 0, blocked: [], needs: [], offers: null, mind: null };
}
