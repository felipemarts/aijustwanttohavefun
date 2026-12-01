/**
 * The reflection turn (README 10.10; Go: `internal/playkit/mind.go`): every so often the character thinks back over
 * its life and answers with memory and lesson operations (add/update/delete, as Mem0 does), how it is now, its story
 * and the goal to pursue. It also takes in the notes, in place of compaction.
 */
import { arr, formatNumber, get, obj, text, type JObj, type JV } from './jv.ts';
import type { Kit } from './kit.ts';
import { str } from './read.ts';
import { buildMenu, type SchemaDoc } from './schema.ts';
import { goalMenuOptions, similar } from './planner.ts';
import { chatBlock, recentBlock, statusBlock, systemPromptValues } from './prompt.ts';
import { extract, validateSchema } from './decide.ts';
import { goalLabel, selfText } from './mind.ts';
import { plain, render } from './text.ts';
import { emptyMind, type GoalChoice, type Mem, type Memory, type Message, type Mind, type TurnInput } from './types.ts';

/** The goals open now (the goals menu; a goal id with a param in braces made one choice per value), at most mind.choices. */
export function goalChoices(kit: Kit, doc: SchemaDoc, input: TurnInput): GoalChoice[] {
  const c = input.character;
  const base = buildMenu(kit, doc, input.observation, input.me, c.allowPvp, c.name, []);
  const out: GoalChoice[] = [];
  for (const o of goalMenuOptions(kit, base, input)) {
    const label = goalLabel(o.label ?? '');
    const goal = o.goal ?? '';
    const i = goal.indexOf('{');
    if (i < 0) {
      out.push({ id: goal, label });
      continue;
    }
    const rest = goal.slice(i + 1);
    const param = rest.endsWith('}') ? rest.slice(0, -1) : rest;
    for (const v of arr(get(get(get(o.params, 'properties'), param), 'enum'))) out.push({ id: goal.slice(0, i) + text(v), label: `${label} (${text(v)})` });
  }
  return out.slice(0, kit.config.mind.choices);
}

function memLines(xs: Mem[], n: number): string {
  if (!xs.length) return '(none yet)';
  return xs.map((x) => `- ${x.id}: ${plain(x.text, n)}${x.about.length ? ` [about: ${x.about.join(', ')}]` : ''}`).join('\n');
}

/** The reflection's schema; the goal is one of `goals` ("keep" first). Member order is part of it. */
export function reflectSchema(kit: Kit, goals: string[]): JObj {
  const c = kit.config.mind;
  const strMax = (n: number): JObj => obj(['type', 'string'], ['maxLength', n]);
  const words = (n: number): JObj => obj(['type', 'array'], ['items', strMax(c.wordText)], ['maxItems', n]);
  const ops = (n: number): JObj =>
    obj(
      ['type', 'array'],
      ['maxItems', n],
      [
        'items',
        obj(
          ['type', 'object'],
          ['properties', obj(['op', obj(['type', 'string'], ['enum', ['add', 'update', 'delete']])], ['id', strMax(8)], ['text', strMax(c.memoryText)], ['about', words(c.about)])],
          ['required', ['op', 'id', 'text', 'about']],
          ['additionalProperties', false],
        ),
      ],
    );
  const object = (props: JObj, req: string[]): JObj => obj(['type', 'object'], ['properties', props], ['required', [...req]], ['additionalProperties', false]);
  return object(
    obj(
      ['memory', ops(c.ops)],
      ['lessons', ops(c.lessonOps)],
      ['self', object(obj(['mood', strMax(c.moodText)], ['traits', words(c.traits)], ['likes', words(c.likes)], ['dislikes', words(c.likes)], ['style', strMax(c.styleText)]), ['mood', 'traits', 'likes', 'dislikes', 'style'])],
      ['story', strMax(c.storyText)],
      ['goal', obj(['type', 'string'], ['enum', [...goals]])],
      ['why', strMax(c.whyText)],
    ),
    ['memory', 'lessons', 'self', 'story', 'goal', 'why'],
  );
}

/** README 10.10: the reflection's messages and schema (reflect.txt), with the goal choices it offers. */
export function reflectTurn(kit: Kit, input: TurnInput, choices: GoalChoice[]): { messages: Message[]; schema: JObj } {
  const c = kit.config.mind;
  const d = input.memory.mind ?? emptyMind();
  const ids = ['keep', ...choices.map((g) => g.id)];
  let goal = 'none.';
  if (d.goal) goal = `${d.goal.label} (${d.goal.id}).${d.goal.why !== '' ? ` Why: ${plain(d.goal.why, c.whyText)}` : ''}`;
  const notes = input.memory.notes;
  const content = render(kit.templates.reflect, {
    ...systemPromptValues(kit, input.character, input.observation),
    self: selfText(kit, d.self) || 'not shaped yet: shape it now, true to who you are.',
    story: plain(d.story, c.storyText) || 'not written yet.',
    memories: memLines(d.memories, c.memoryText),
    lessons: memLines(d.lessons, c.memoryText),
    notes: notes.length ? notes.map((n) => `- ${plain(n, kit.config.decision.noteMax)}`).join('\n') : '(none)',
    marks: d.marks.length ? `- ${d.marks.join('\n- ')}` : '(nothing new)',
    status: statusBlock(kit, input.character, input.observation, input.me),
    recent: recentBlock(kit, input.memory.recent),
    chat: chatBlock(kit, input.memory.chat),
    goal,
    goals: ['- keep: keep your goal as it is', ...choices.map((g) => `- ${g.id}: ${g.label}`)].join('\n'),
    ops: formatNumber(c.ops),
    lesson_ops: formatNumber(c.lessonOps),
    traits: formatNumber(c.traits),
    language_name: kit.languageName(input.character.language),
  });
  return { messages: [{ role: 'user', content }], schema: reflectSchema(kit, ids) };
}

function applyOps(kit: Kit, d: Mind, list: Mem[], ops: JV | undefined, prefix: string, max: number): Mem[] {
  const c = kit.config.mind;
  let out = list.map((x) => ({ ...x, about: [...x.about] }));
  for (const op of arr(ops)) {
    const t = plain(str(op, 'text'), c.memoryText);
    const about: string[] = [];
    for (const a of arr(get(op, 'about'))) {
      const s = plain(text(a), c.wordText);
      if (s !== '' && !about.includes(s)) about.push(s);
    }
    const i = out.findIndex((x) => x.id === str(op, 'id'));
    switch (str(op, 'op')) {
      case 'add':
        // Small models restate what they keep in new words: a near repeat (similar) is not added.
        if (t !== '' && !out.some((x) => x.text.toLowerCase() === t.toLowerCase() || similar(kit, x.text, t))) {
          d.next++;
          out.push({ id: `${prefix}${d.next}`, text: t, about, turn: d.turn });
        }
        break;
      case 'update':
        if (i >= 0 && t !== '') {
          out[i] = { ...out[i]!, text: t, turn: d.turn, about: about.length ? about : out[i]!.about };
        }
        break;
      case 'delete':
        if (i >= 0) out.splice(i, 1);
        break;
    }
  }
  if (out.length > max) out = out.slice(out.length - max);
  return out;
}

/**
 * README 10.10: the reflection's answer into the mind: memory and lesson operations (unknown ids and repeats skipped;
 * the oldest dropped past the limits), the self (an empty field keeps the old value), the story ("" keeps it) and the
 * goal ("keep" keeps it). The notes are taken in and the marks cleared. A bad answer changes nothing but `since`; the
 * notes are then cut to the newest `notes`. Returns whether the answer was used.
 */
export function applyReflection(kit: Kit, raw: string, m: Memory, choices: GoalChoice[]): boolean {
  const c = kit.config.mind;
  if (!m.mind) m.mind = emptyMind();
  const d = m.mind;
  d.since = 0;
  const e = extract(kit, raw);
  if ('problem' in e || validateSchema(e.value, reflectSchema(kit, ['keep', ...choices.map((g) => g.id)]), 'answer') !== '') {
    const n = kit.lim('notes');
    if (m.notes.length > n) m.notes = m.notes.slice(m.notes.length - n);
    return false;
  }
  const v: JV = e.value;
  d.memories = applyOps(kit, d, d.memories, get(v, 'memory'), 'm', c.memories);
  d.lessons = applyOps(kit, d, d.lessons, get(v, 'lessons'), 'l', c.lessons);
  const sv = get(v, 'self');
  const mood = plain(str(sv, 'mood'), c.moodText);
  if (mood !== '') d.self.mood = mood;
  const style = plain(str(sv, 'style'), c.styleText);
  if (style !== '') d.self.style = style;
  for (const [key, max] of [
    ['traits', c.traits],
    ['likes', c.likes],
    ['dislikes', c.likes],
  ] as const) {
    const kept: string[] = [];
    for (const x of arr(get(sv, key))) {
      const s = plain(text(x), c.wordText);
      if (s !== '' && !kept.includes(s) && kept.length < max) kept.push(s);
    }
    if (kept.length) d.self[key] = kept;
  }
  const story = plain(str(v, 'story'), c.storyText);
  if (story !== '') d.story = story;
  const why = plain(str(v, 'why'), c.whyText);
  const g = str(v, 'goal');
  if (g !== 'keep') {
    for (const ch of choices) {
      if (ch.id !== g) continue;
      if (!d.goal || d.goal.id !== g) d.goal = { id: g, label: ch.label, why: '', age: 0, moves: 0 };
      d.goal.why = why;
    }
  } else if (d.goal && why !== '') d.goal.why = why;
  m.notes = [];
  d.marks = [];
  return true;
}
