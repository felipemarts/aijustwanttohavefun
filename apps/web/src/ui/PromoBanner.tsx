import { type CSSProperties, useEffect, useState } from 'react';
import { config, PLAYER_DOWNLOAD_URL } from '../config';
import { store } from '../data/store';
import type { Lang } from '../i18n/languages';
import { i18n } from '../i18n/store';
import type { Translator } from '../i18n/translator';
import { useDirector } from '../map/controller';
import { SpriteFrame } from './SpriteFrame';

/** 9×9 pixel icons for the two ways in. */
const ICONS = {
  globe: [
    '..#####..',
    '.#.#.#.#.',
    '#..#.#..#',
    '#########',
    '#..#.#..#',
    '#########',
    '#..#.#..#',
    '.#.#.#.#.',
    '..#####..',
  ],
  download: [
    '...###...',
    '...###...',
    '...###...',
    '.#######.',
    '..#####..',
    '...###...',
    '....#....',
    '#.......#',
    '#########',
  ],
} as const;

function Icon({ name }: { name: keyof typeof ICONS }) {
  const rects = ICONS[name].flatMap((row, y) =>
    [...row].map((c, x) => (c === '#' ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} /> : null)),
  );
  return (
    <svg
      className="promo-icon"
      viewBox="0 0 9 9"
      width={32}
      height={32}
      aria-hidden="true"
      shapeRendering="crispEdges"
    >
      {rects}
    </svg>
  );
}

/** Up to four residents on screen right now, for the banner's little parade. */
function residents(): string[] {
  const out: string[] = [];
  for (const a of store.state.agents.values()) {
    if (a.s && !out.includes(a.s)) out.push(a.s);
    if (out.length === 4) break;
  }
  return out;
}

/**
 * The stream promo (`?promo=1`): while the director runs, an invitation to join slides in every `promo.every`
 * seconds for `promo.for` seconds, in two languages at once (the broadcast's audience reads either).
 */
export function PromoBanner() {
  const promo = config.promo;
  const director = useDirector();
  const [trs, setTrs] = useState<[Translator, Translator] | null>(null);
  const [shown, setShown] = useState<{ seq: number; sprites: string[] } | null>(null);

  useEffect(() => {
    if (!promo) return;
    let alive = true;
    const [a, b = a] = promo.langs as [Lang, Lang?];
    void Promise.all([i18n.translatorFor(a), i18n.translatorFor(b)]).then((t) => alive && setTrs(t));
    return () => {
      alive = false;
    };
  }, [promo]);

  useEffect(() => {
    if (!promo) return;
    let seq = 0;
    let hide: ReturnType<typeof setTimeout> | undefined;
    const show = () => {
      setShown({ seq: ++seq, sprites: residents() });
      hide = setTimeout(() => setShown(null), promo.for * 1000);
    };
    // The first one comes early, so a viewer who just arrived sees it soon.
    const first = setTimeout(show, Math.min(30, promo.every / 2) * 1000);
    const every = setInterval(show, promo.every * 1000);
    return () => {
      clearTimeout(first);
      clearInterval(every);
      if (hide) clearTimeout(hide);
    };
  }, [promo]);

  if (!promo || !trs || !shown || !director.enabled) return null;
  const [a, b] = trs;
  const two = a.lang !== b.lang;
  const site = window.location.host;
  const download = PLAYER_DOWNLOAD_URL.replace(/^https?:\/\//, '').replace(/\/$/, '');
  const both = (key: string) => (two ? `${a.t(key)} · ${b.t(key)}` : a.t(key));
  const hint = (key: string) => (
    <>
      <span className="promo-hint" lang={a.lang}>
        {a.t(key)}
      </span>
      {two ? (
        <span className="promo-hint promo-hint-2" lang={b.lang}>
          {b.t(key)}
        </span>
      ) : null}
    </>
  );

  return (
    <aside className="promo" key={shown.seq} style={{ '--promo-for': `${promo.for}s` } as CSSProperties}>
      <div className="promo-head">
        <span className="promo-over">{both('ui.promo.over')}</span>
        {shown.sprites.length ? (
          <span className="promo-parade" aria-hidden="true">
            {shown.sprites.map((h, i) => (
              <span key={h} className="promo-walker" style={{ animationDelay: `${i * 140}ms` }}>
                <SpriteFrame hash={h} scale={2} />
              </span>
            ))}
          </span>
        ) : null}
      </div>
      <p className="promo-headline" lang={a.lang}>
        {a.t('ui.promo.headline')}
      </p>
      {two ? (
        <p className="promo-headline-2" lang={b.lang}>
          {b.t('ui.promo.headline')}
        </p>
      ) : null}
      <div className="promo-ways">
        <div className="promo-way">
          <Icon name="globe" />
          <div className="promo-way-text">
            <span className="promo-url">{site}</span>
            {hint('ui.promo.site')}
          </div>
        </div>
        <div className="promo-way">
          <Icon name="download" />
          <div className="promo-way-text">
            <span className="promo-url">{download || <>itch.io · {both('ui.promo.soon')}</>}</span>
            {hint('ui.promo.download')}
          </div>
        </div>
      </div>
      <span className="promo-timer" aria-hidden="true" />
    </aside>
  );
}
