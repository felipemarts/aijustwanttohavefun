/**
 * URL switches: `?mock=1` (in-browser simulation), `?stress=500`, `?debug=1`, `?phase=night`, `?zoom=2`,
 * `?built=all` (mock: every village project already built).
 * Stream promo (a 24/7 broadcast of director mode): `?promo=1` shows an invitation to join every `promoEvery`
 * seconds (default 360) for `promoFor` seconds (default 25), in the two languages of `promoLangs` (default
 * `en,pt-BR`). `?sound=1` turns the spoken director on without the viewer's click: a capture tool driving the page
 * has no viewer to click (it supplies its own speech engine in place of the browser's). `?stay=40` holds each star of
 * the director at least that many seconds (12 to 300).
 */
import type { DayPhase } from '@ajwf/shared';
import { isLang, type Lang } from './i18n/languages';

/**
 * Where the desktop player is downloaded, shown by the stream promo ("" until it is published: the promo says
 * "coming soon"). A constant, never a URL parameter: anyone could share a link to this site showing their own
 * "download".
 */
export const PLAYER_DOWNLOAD_URL = 'https://felipemarts.itch.io/aijustwanttohavefun';

export type AppConfig = {
  mock: boolean;
  stress: number;
  debug: boolean;
  phase: DayPhase | null;
  zoom: number | null;
  reducedMotion: boolean;
  builtAll: boolean;
  promo: { every: number; for: number; langs: Lang[] } | null;
  sound: boolean;
  stay: number | null;
};

export function parseConfig(search: string, reducedMotion: boolean): AppConfig {
  const q = new URLSearchParams(search);
  const stress = Math.max(0, Math.min(5000, Number.parseInt(q.get('stress') ?? '0', 10) || 0));
  const phase = q.get('phase');
  const zoom = Number.parseFloat(q.get('zoom') ?? '');
  return {
    mock: q.get('mock') === '1' || stress > 0,
    stress,
    debug: q.get('debug') === '1',
    phase: phase === 'dawn' || phase === 'day' || phase === 'dusk' || phase === 'night' ? phase : null,
    zoom: Number.isFinite(zoom) && zoom > 0.1 && zoom <= 8 ? zoom : null,
    reducedMotion,
    builtAll: q.get('built') === 'all',
    promo: q.get('promo') === '1' ? parsePromo(q) : null,
    sound: q.get('sound') === '1',
    stay: parseStay(q.get('stay')),
  };
}

function parseStay(v: string | null): number | null {
  const n = Number.parseInt(v ?? '', 10);
  return Number.isFinite(n) ? Math.max(12, Math.min(300, n)) : null;
}

function parsePromo(q: URLSearchParams): { every: number; for: number; langs: Lang[] } {
  const secs = (name: string, def: number, min: number, max: number) => {
    const n = Number.parseInt(q.get(name) ?? '', 10);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : def;
  };
  const langs = [...new Set((q.get('promoLangs') ?? '').split(','))].filter(isLang).slice(0, 2);
  return {
    every: secs('promoEvery', 360, 60, 7200),
    for: secs('promoFor', 25, 8, 600),
    langs: langs.length ? langs : ['en', 'pt-BR'],
  };
}

export const config: AppConfig =
  typeof window === 'undefined'
    ? parseConfig('', false)
    : parseConfig(
        window.location.search,
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
      );
