/** The playkit's data (playkit.json and the templates) as the port uses it. Go: `internal/playkit/kit.go`. */
import { PLAYKIT_JSON, TEMPLATES } from './kit-data.ts';
import { at, text, type JV } from './jv.ts';
import { lower } from './text.ts';

export type PaceName = 'relaxed' | 'normal' | 'active';

export type Config = {
  version: string;
  decision: { thoughtMax: number; noteMax: number; textMax: number; rawMax: number; forbiddenKeys: string[]; forbiddenText: string[] };
  excludedActions: string[];
  alwaysOffered: string[];
  omitParams: { action: string; param: string }[];
  pvpActions: string[];
  supportiveSkillTargets: string[];
  narrow: { action: string; param: string; from: string; pvpFrom?: string }[];
  fallbackActions: string[];
  stepHints: Record<string, string>;
  limits: Record<string, number>;
  refreshMeAfter: string[];
  wakeKinds: string[];
  wakeOnName: string[];
  pace: Record<PaceName, { sessionTurns: number; gapSeconds: number; pollSeconds: number }>;
  ap: { stopBelow: number; resumeAt: number; regenSeconds: number };
  requests: { perMinute: number; turnGapMs: number; cooldownWaitSeconds: number; maxRetryAfterSeconds: number };
  sampling: { temperature: number; topK: number; repeatPenalty: number; maxTokens: number; chatMaxTokens: number };
  languages: Record<string, string>;
  /** Playkit v2 (README 10.2): the curated menu and its modes. */
  planner: {
    menuSize: number;
    ownerMenuSize: number;
    fleeBelow: number;
    recoverBelow: number;
    potionBelow: number;
    recoverWaitSeconds: number;
    healingItems: string[];
    healSkills: string[];
    restFlag: string;
    visitWindow: number;
    visitMax: number;
    deaths: number;
    safeAccepts: string[];
    fallback: string;
    blockedCodes: string[];
    blockedTurns: number;
    boardFlag: string;
    townHallFlag: string;
    /** Work per unit of an input by how it is got (buy, gather, drop), added to the steps there (README 10.5 craft). */
    craftWork: Record<string, number>;
    /**
     * README 10.9: the main param of each action (the refused target waits, not the action), how long a need is kept
     * (needTurns; goalTurns for gold and levels), how many, the seconds a turn takes (to count a wait in turns), and
     * the actions offered as goals when they are legal.
     */
    needParams: Record<string, string>;
    needTurns: number;
    goalTurns: number;
    needsMax: number;
    waitTurnSeconds: number;
    goals: { action: string; label: string }[];
  };
  /** Playkit v2 (README 10.3): when the character talks, and how its lines are kept apart. */
  speech: {
    actions: string[];
    remember: number;
    similar: number;
    opener: number;
    maxUnanswered: number;
    quietTurns: number;
    addressedTurns: number;
    promptAfter: number;
    examples: Record<string, string[]>;
    politeMarkers: string[];
  };
  /** Playkit v2 (README 10.7): `CharacterSummary.stuck`. */
  stuck: { window: number; refused: number; noProgressTurns: number; lostTurns: number; progressActions: string[] };
  engine: { timeoutBaseSeconds: number; floorTokensPerSecond: number; backoffSeconds: number };
  /** README 10.10: the mind (reflection, memories, lessons, self, goal). */
  mind: {
    reflectEvery: number;
    reflectMin: number;
    reflectMarks: number;
    memories: number;
    shown: number;
    memoryText: number;
    about: number;
    ops: number;
    lessons: number;
    lessonOps: number;
    moodText: number;
    traits: number;
    likes: number;
    wordText: number;
    styleText: number;
    storyText: number;
    whyText: number;
    marks: number;
    markText: number;
    markActions: string[];
    choices: number;
    goalTurns: number;
    exploreMoves: number;
    maxTokens: number;
  };
};

export type TemplateName = 'system' | 'turn' | 'retry' | 'chat' | 'compact' | 'reflect';

const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

export class Kit {
  readonly config: Config;
  readonly templates: Record<TemplateName, string>;

  constructor(config: Config = JSON.parse(PLAYKIT_JSON) as Config, templates: Record<string, string> = TEMPLATES) {
    this.config = config;
    const t = {} as Record<TemplateName, string>;
    for (const name of ['system', 'turn', 'retry', 'chat', 'compact', 'reflect'] as const) {
      const tpl = templates[name];
      if (typeof tpl !== 'string') throw new Error(`playkit: missing template ${name}`);
      t[name] = tpl.replace(/\r\n/g, '\n');
    }
    this.templates = t;
  }

  get version(): string {
    return this.config.version;
  }

  /** A limit from playkit.json; a missing one is a programming error. */
  lim(name: string): number {
    if (!own(this.config.limits, name)) throw new Error(`playkit: unknown limit ${name}`);
    return this.config.limits[name]!;
  }

  /** The table entry for the tag, else for its primary subtag, else the tag itself. */
  languageName(tag: string): string {
    const l = this.config.languages;
    if (own(l, tag)) return l[tag]!;
    const primary = tag.split('-')[0]!;
    return own(l, primary) ? l[primary]! : tag;
  }

  /** README 10.2: the tone examples of a language: the exact tag, else the first tag (sorted) with the same primary subtag, else English. */
  voiceExamples(tag: string): string[] {
    const ex = this.config.speech.examples;
    if (own(ex, tag)) return ex[tag]!;
    const primary = tag.split('-')[0]!;
    for (const t of Object.keys(ex).sort()) if (t.split('-')[0] === primary) return ex[t]!;
    return own(ex, 'en') ? ex.en! : [];
  }

  /** README 10.2: the persona asks for a clean voice (it contains a polite marker, lower-cased). */
  polite(persona: string): boolean {
    const low = lower(persona);
    return this.config.speech.politeMarkers.some((m) => low.includes(m));
  }

  /** README 6.4: a kind in wakeKinds, or in wakeOnName with the character's name in its text (lower-cased). */
  wakes(event: JV, name: string): boolean {
    const kind = text(at(event, 'kind'));
    if (this.config.wakeKinds.includes(kind)) return true;
    if (this.config.wakeOnName.includes(kind) && name !== '') return text(at(event, 'untrusted_text')).toLowerCase().includes(name.toLowerCase());
    return false;
  }

  refreshesMe(action: string): boolean {
    return this.config.refreshMeAfter.includes(action);
  }
}
