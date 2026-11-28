/**
 * The playkit, ported from `clients/playkit` (README section 1, the decision seam). `Playkit` is the brain the core
 * thinks with; everything else (HTTP, storage, scheduling) is the core's business. Every function here is
 * deterministic and is checked byte for byte against `clients/playkit/vectors`.
 */
import type { JV } from './jv.ts';
import { Kit } from './kit.ts';
import { decide, resolve } from './decide.ts';
import { applyCompaction, chatTurn, compactionTurn, heard, recentOf, remember } from './memory.ts';
import { buildTurn, nextStep, retryMessages } from './prompt.ts';
import { parseSchemaDoc, type Menu, type SchemaDoc } from './schema.ts';
import { stuckReason, track } from './planner.ts';
import { stripName } from './text.ts';
import { observe, observeProbe, parseWorldMap, toProbe, worldPath } from './world.ts';
import type { ChatInput, ChatLine, Decision, GameErr, Memory, Message, Recent, Resolution, Turn, TurnInput, Update, World, WorldMap } from './types.ts';

export class Playkit {
  readonly kit: Kit;
  constructor(kit: Kit = new Kit()) {
    this.kit = kit;
  }

  get version(): string {
    return this.kit.version;
  }

  parseSchemaDoc(body: string | JV): SchemaDoc {
    return parseSchemaDoc(body);
  }
  buildTurn(doc: SchemaDoc, input: TurnInput): Turn {
    return buildTurn(this.kit, doc, input);
  }
  retryMessages(base: Message[], answer: string, problem: string): Message[] {
    return retryMessages(this.kit, base, answer, problem);
  }
  decide(raw: string, menu: Menu): { decision: Decision } | { problem: string } {
    return decide(this.kit, raw, menu);
  }
  resolve(menu: Menu, first: string, retry: ((problem: string) => Promise<string>) | null): Promise<Resolution> {
    return resolve(this.kit, menu, first, retry);
  }
  heard(messages: JV | undefined): { chat: ChatLine[]; events: string[] } {
    return heard(messages);
  }
  remember(memory: Memory, recent: Recent | null, note: string, chat: ChatLine[]): boolean {
    return remember(this.kit, memory, recent, note, chat);
  }
  recentOf(action: string, params: JV, ok: boolean, narration: string, error?: GameErr): Recent {
    return recentOf(action, params, ok, narration, error);
  }
  observe(world: World, observation: JV): void {
    observe(this.kit, world, observation);
  }
  /** README 10.1: GET /api/public/rooms/<id> joins the world map. */
  observeProbe(world: World, id: string, probe: JV): void {
    observeProbe(world, id, probe);
  }
  /** README 10.1: the rooms behind the current exits to probe. */
  toProbe(world: World, observation: JV): string[] {
    return toProbe(world, observation);
  }
  /** README 10.1: the body of GET /api/public/world. Throws on text that is not JSON. */
  parseWorldMap(body: string | JV): WorldMap {
    return parseWorldMap(body);
  }
  /** README 10.4: memory upkeep after every turn (and once at session start with the /look chat lines). */
  track(memory: Memory, update: Update): void {
    track(this.kit, memory, update);
  }
  /** README 10.7: "refusals", "lost", "no_progress", or "". */
  stuckReason(memory: Memory): string {
    return stuckReason(this.kit, memory);
  }
  /** README 10.7: a thought as the owner reads it, without a leading own name. */
  stripName(thought: string, name: string): string {
    return stripName(thought, name);
  }
  path(world: World, from: string, to: string): string[] {
    return worldPath(world, from, to);
  }
  nextStep(observation: JV, me: JV, world: World): string {
    return nextStep(this.kit, observation, me, world);
  }
  compactionTurn(name: string, notes: string[]): ReturnType<typeof compactionTurn> {
    return compactionTurn(this.kit, name, notes);
  }
  applyCompaction(raw: string, notes: string[]): string[] {
    return applyCompaction(this.kit, raw, notes);
  }
  chatTurn(input: ChatInput): Message[] {
    return chatTurn(this.kit, input);
  }
  wakes(event: JV, name: string): boolean {
    return this.kit.wakes(event, name);
  }
  refreshesMe(action: string): boolean {
    return this.kit.refreshesMe(action);
  }
}

export { Kit, type Config, type PaceName } from './kit.ts';
export * from './types.ts';
export { buildPlan, sameOpener, similar, stuckReason, tooSimilar, track, type Plan } from './planner.ts';
export { SchemaDoc, ACTION_STEPS, MENU_STEPS, buildMenu, findAction, findOne, menuNames, paramsText, resting, signature, source, type Menu, type MenuAction, type ActionStep, type MenuStep } from './schema.ts';
export { ERR_NOT_JSON, extract, validateSchema } from './decide.ts';
export * as jv from './jv.ts';
export * as text from './text.ts';
export * from './codec.ts';
