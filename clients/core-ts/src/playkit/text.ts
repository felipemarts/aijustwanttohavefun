/** The playkit's text rules (README 2; Go: `internal/playkit/text.go`). Lengths are code points. */
import { codePoints, quote, wellFormed } from './jv.ts';

/** The playkit's whitespace: U+0009..U+000D, U+0020, U+0085, U+00A0, U+2028, U+2029. Nothing else. */
export function isSpace(ch: string): boolean {
  const r = ch.codePointAt(0)!;
  return (r >= 0x09 && r <= 0x0d) || r === 0x20 || r === 0x85 || r === 0xa0 || r === 0x2028 || r === 0x2029;
}

/** Every run of whitespace becomes one space; both ends trimmed. */
export function oneLine(s: string): string {
  let out = '';
  let space = false;
  for (const ch of wellFormed(s)) {
    if (isSpace(ch)) {
      space = true;
      continue;
    }
    if (space && out.length > 0) out += ' ';
    space = false;
    out += ch;
  }
  return out;
}

/** At most n code points: a longer string becomes its first n-1 code points and "…". */
export function clip(s: string, n: number): string {
  if (n <= 0) return '';
  const cps = codePoints(s);
  if (cps.length <= n) return wellFormed(s);
  return `${cps.slice(0, n - 1).join('')}…`;
}

/** Game text, names and the owner's text: one line, no `<` or `>`, clipped. */
export function plain(s: string, n: number): string {
  let t = oneLine(s);
  if (t.includes('<') || t.includes('>')) t = oneLine(t.replace(/[<>]/g, ''));
  return clip(t, n);
}

/** Text written by another player's agent: one line, clipped, then quoted. */
export function quoted(s: string, n: number): string {
  return quote(clip(oneLine(s), n));
}

/** Removes the playkit's whitespace from both ends. */
export function trimSpace(s: string): string {
  const cps = codePoints(s);
  let a = 0;
  let b = cps.length;
  while (a < b && isSpace(cps[a]!)) a++;
  while (b > a && isSpace(cps[b - 1]!)) b--;
  return cps.slice(a, b).join('');
}

const NAME = /^[a-z_]+$/;

/**
 * Fills a template (README 2.2): one left-to-right pass replacing `{{name}}` present in `values` (values are not
 * scanned again), then empty lines tidied. Templates are stored with CRLF already turned into LF.
 */
export function render(template: string, values: Record<string, string>): string {
  const tpl = template.endsWith('\n') ? template.slice(0, -1) : template;
  let out = '';
  let i = 0;
  while (i < tpl.length) {
    if (tpl.startsWith('{{', i)) {
      const end = tpl.indexOf('}}', i + 2);
      if (end >= 0) {
        const name = tpl.slice(i + 2, end);
        if (NAME.test(name) && Object.prototype.hasOwnProperty.call(values, name)) {
          out += values[name];
          i = end + 2;
          continue;
        }
      }
    }
    out += tpl[i];
    i++;
  }
  return tidy(out);
}

function tidy(s: string): string {
  const out: string[] = [];
  for (const l of s.split('\n')) {
    if (l === '' && (out.length === 0 || out[out.length - 1] === '')) continue;
    out.push(l);
  }
  while (out.length > 0 && out[out.length - 1] === '') out.pop();
  return out.join('\n');
}

export const joinList = (items: readonly string[]): string => items.join(', ');

/**
 * Lower case one code point at a time, as Go's `strings.ToLower` does (simple case mapping: no final-sigma rule, and
 * U+0130 becomes a plain "i").
 */
export function lower(s: string): string {
  if (!/[^\p{ASCII}]/u.test(s)) return s.toLowerCase();
  let out = '';
  for (const ch of s) {
    const l = ch.toLowerCase();
    out += codePoints(l).length > 1 ? codePoints(l)[0]! : l;
  }
  return out;
}

/** Upper case of one code point where it maps to one code point (Go's simple mapping); else the code point itself. */
function upperOne(ch: string): string {
  const u = ch.toUpperCase();
  return codePoints(u).length === 1 ? u : ch;
}

/** README 10.3: lower-cased words, the maximal runs of Unicode letters and digits. */
export function words(s: string): string[] {
  return lower(s).match(/[\p{L}\p{Nd}]+/gu) ?? [];
}

/**
 * For text a length cap may have cut mid-word (thought, note): shorter than n code points, unchanged; else the first
 * n-1 code points, cut back to the last whitespace when that falls in the second half, trimmed, then "…".
 */
export function clipWords(s: string, n: number): string {
  let r = codePoints(s);
  if (r.length < n || n <= 1) return s;
  r = r.slice(0, n - 1);
  for (let i = r.length - 1; i >= Math.floor(n / 2); i--) {
    if (isSpace(r[i]!)) {
      r = r.slice(0, i);
      break;
    }
  }
  return `${trimSpace(r.join(''))}…`;
}

const NAME_END = /^[\t\n\v\f\r ,:-]/;
const NAME_TRIM = /^[\t\n\v\f\r \u0085\u00a0\u2028\u2029,:-]+/;

/**
 * README 10.7: a thought as the owner reads it, without a leading own name (with what follows it: whitespace, `,`,
 * `:`, `-` or `'s `), the first letter left upper-cased. Small models write "Tilda needs to..." whatever the prompt.
 */
export function stripName(s: string, name: string): string {
  const n = codePoints(name).length;
  const cps = codePoints(s);
  if (name === '' || cps.length < n || lower(cps.slice(0, n).join('')) !== lower(name)) return s;
  let rest = cps.slice(n).join('');
  if (!(rest === '' || rest.startsWith("'s ") || rest.startsWith('’s ') || NAME_END.test(rest))) return s;
  if (rest.startsWith("'s ")) rest = rest.slice(3);
  if (rest.startsWith('’s ')) rest = rest.slice(3);
  rest = rest.replace(NAME_TRIM, '');
  if (rest === '') return s;
  const first = codePoints(rest)[0]!;
  return upperOne(first) + rest.slice(first.length);
}
