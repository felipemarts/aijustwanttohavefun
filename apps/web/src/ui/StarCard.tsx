import { useEffect, useState } from 'react';
import { type FullProfile, parseFullProfile } from '../data/api';
import { store, useAgentPos, useLiveVillage } from '../data/store';
import { parseVitals, type Pool, type ShownVitals, starVitals, VITALS } from '../data/vitals';
import { useT } from '../i18n/store';
import type { Translator } from '../i18n/translator';
import { useDirector, useStarView } from '../map/controller';
import type { Activity } from '../view/activity';
import { titleText } from './AgentCard';
import { GuildBanner, PixelIcon } from './common';
import { useApp } from './context';
import { safeLang } from './LogLine';
import { SpriteFrame } from './SpriteFrame';
import { fmtInt } from '../view/format';

/** Profiles of recent stars, so a star who comes back shows at once (refreshed after a minute). */
const cache = new Map<string, { at: number; profile: FullProfile | null }>();

function useStarProfile(name: string | null): FullProfile | null {
  const { source } = useApp();
  const tr = useT();
  const [profile, setProfile] = useState<FullProfile | null>(() => (name ? (cache.get(name)?.profile ?? null) : null));
  useEffect(() => {
    if (!name) return;
    const hit = cache.get(name);
    setProfile(hit?.profile ?? null);
    if (hit && Date.now() - hit.at < 60_000) return;
    let alive = true;
    void source
      .getJson(`/api/public/agents/${encodeURIComponent(name)}?lang=${encodeURIComponent(tr.lang)}`)
      .then((body) => {
        const p = parseFullProfile(body);
        cache.set(name, { at: Date.now(), profile: p });
        if (cache.size > 40) cache.delete(cache.keys().next().value!);
        if (alive) setProfile(p);
      });
    return () => {
      alive = false;
    };
  }, [name, source, tr.lang]);
  return profile;
}

/**
 * The star's vitals as the delayed screen may show them. While the card is up (director on) and the tab is visible,
 * the vitals route is polled every few seconds in real time; the samples wait in `starVitals` until the display
 * clock reaches the time they describe. A monster's blow on the star moves the HP bar at once (its event comes on
 * the delayed clock already), and the pick is redone every second as the display clock moves.
 */
function useStarVitals(name: string | null): ShownVitals | null {
  const { source } = useApp();
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!name) return;
    let alive = true;
    const poll = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void source.getJson(`/api/public/agents/${encodeURIComponent(name)}/vitals`).then((body) => {
        const s = parseVitals(body);
        if (alive && s && s.name === name) starVitals.add(s);
      });
    };
    poll();
    const polling = setInterval(poll, VITALS.pollMs);
    const ticking = setInterval(() => redraw((n) => n + 1), 1000);
    const off = store.onChanges((ch) => {
      let hit = false;
      for (const ev of ch.events) if (starVitals.hit(ev, name)) hit = true;
      if (hit) redraw((n) => n + 1);
    });
    return () => {
      alive = false;
      clearInterval(polling);
      clearInterval(ticking);
      off();
    };
  }, [name, source]);
  return name ? starVitals.at(name, store.displayNow()) : null;
}

type VitalKey = 'hp' | 'mp' | 'xp' | 'ap';

/**
 * HP, MP and XP to the next level as stepped pixel bars; a pool nothing told yet is left out. AP is not shown: with the
 * stream's generous AP it says nothing to a viewer (the route still carries it).
 */
function StarVitals({ name, v, level }: { name: string; v: ShownVitals; level: number | null }) {
  const tr = useT();
  const n = (x: number) => fmtInt(tr.lang, Math.floor(x));
  const rows: { key: VitalKey; pool: Pool; text: string; aria: string }[] = [];
  const plain = (key: Exclude<VitalKey, 'xp'>, pool: Pool | null) => {
    if (!pool) return;
    const p = { cur: n(pool[0]), max: n(pool[1]) };
    rows.push({ key, pool, text: `${p.cur}/${p.max}`, aria: tr.t(`ui.director.vitals.${key}_aria`, p) });
  };
  plain('hp', v.hp);
  plain('mp', v.mp);
  if (v.xp) {
    const pct = Math.min(99, Math.floor((v.xp[0] / v.xp[1]) * 100));
    const next = (v.lvl ?? level ?? 0) + 1;
    rows.push({ key: 'xp', pool: v.xp, text: tr.t('ui.director.vitals.xp_pct', { pct }), aria: tr.t('ui.director.vitals.xp_aria', { pct, level: next }) });
  }
  if (!rows.length) return null;
  return (
    <div className="star-vitals" role="group" aria-label={tr.t('ui.director.vitals.label', { name })}>
      {rows.map(({ key, pool, text, aria }) => (
        <div key={key} className={`star-vital vital-${key}`} title={aria}>
          <span className="star-vital-name" aria-hidden="true">
            {tr.t(`ui.director.vitals.${key}`)}
          </span>
          <span
            className="star-vital-bar"
            role="meter"
            aria-valuemin={0}
            aria-valuemax={pool[1]}
            aria-valuenow={Math.floor(pool[0])}
            aria-label={aria}
          >
            <span className="star-vital-fill" style={{ inlineSize: `${Math.round(Math.max(0, Math.min(1, pool[0] / pool[1])) * 100)}%` }} />
          </span>
          <span className="star-vital-num" aria-hidden="true">
            {text}
          </span>
        </div>
      ))}
    </div>
  );
}

/** Agent words (a say, a wish, a speech): a text node in a quote, with its language, never markup. */
function Quote({ quote, className = '' }: { quote: NonNullable<Activity['quote']>; className?: string }) {
  const lang = safeLang(quote.lang);
  return (
    <q className={`speech ${className}`} lang={lang ?? undefined} dir="auto">
      {quote.text}
    </q>
  );
}

function line(tr: Translator, a: Activity): string {
  return tr.t(`ui.director.now.${a.key}`, a.params);
}

/**
 * The lower-third of director mode, like a sports broadcast: who the star is (portrait, class, level, title, labels,
 * achievements, their bio), what they are doing now, their last actions, and why the director follows them. It
 * belongs to the director: hidden while paused or during a special moment.
 */
export function StarCard() {
  const tr = useT();
  const d = useDirector();
  const view = useStarView();
  const star = d.enabled && d.star && view.star === d.star ? d.star : null;
  const pos = useAgentPos(star);
  const profile = useStarProfile(star);
  const vitals = useStarVitals(star);
  const village = useLiveVillage();
  if (!star || !view.now) return null;
  const flags = pos?.f ?? '';
  const cls = pos?.c ?? profile?.cls ?? '';
  const level = pos?.l ?? profile?.level ?? null;
  const title = titleText(tr, pos?.t ?? profile?.title ?? null);
  const hash = pos?.s || profile?.spriteHash || '';
  const party = profile?.party ?? null;
  const partyNames = party ? [party.leader && party.leader !== star ? party.leader : null, ...party.members].filter((n): n is string => !!n && n !== star) : [];
  // The newest achievements first (the list comes in the order they were earned).
  const achs = (profile?.achievements ?? []).slice(-3).reverse();
  const now = view.now;
  return (
    <section className="star-card pixel-box" key={star} aria-live="polite" aria-label={tr.t('ui.director.card.label', { name: star })}>
      <div className="star-portrait" aria-hidden="true">
        {hash ? <SpriteFrame hash={hash} scale={3} /> : null}
      </div>
      <div className="star-body">
        <div className="star-head">
          <span className="star-name">{star}</span>
          {cls ? <span className={`chip chip-class class-${cls}`}>{tr.name('class', cls)}</span> : null}
          {level !== null ? <span className="chip">{tr.t('ui.agent.level', { level })}</span> : null}
          {title ? <span className="star-title">{title}</span> : null}
          {view.why ? <span className="star-why">{tr.t(`ui.director.why.${view.why}`)}</span> : null}
        </div>
        <div className="star-labels">
          {profile?.guild ? (
            <span className="chip star-guild">
              <GuildBanner colors={profile.guild.colors} size={14} />
              <q dir="auto">{profile.guild.name}</q>
            </span>
          ) : null}
          {village.civic.mayor === star ? <span className="chip chip-gold">{tr.t('ui.director.label.mayor')}</span> : null}
          {flags.includes('w') || profile?.reputation?.wanted ? <span className="chip chip-danger">{tr.t('ui.agent.wanted')}</span> : null}
          {party ? (
            <span className="chip chip-safe">
              {partyNames.length
                ? tr.t('ui.director.label.party_with', { names: partyNames.slice(0, 2).join(', ') })
                : tr.t('ui.director.label.party', { n: party.n })}
            </span>
          ) : null}
          {flags.includes('d') ? <span className="chip chip-danger">{tr.t('ui.agent.fallen')}</span> : null}
          {profile?.bot || flags.includes('b') ? <span className="chip">{tr.t('ui.director.label.bot')}</span> : null}
          {achs.map((a) => (
            <span key={a} className="chip chip-ach">
              <PixelIcon icon="star" tone="gold" size={11} />
              {tr.name('ach', a)}
            </span>
          ))}
        </div>
        {vitals ? (
          <StarVitals
            name={star}
            level={level}
            // The position says fallen on the same delayed clock: the bar empties with it.
            v={flags.includes('d') && vitals.hp ? { ...vitals, hp: [0, vitals.hp[1]] } : vitals}
          />
        ) : null}
        <div className={`star-now tone-${now.tone}`} key={`${now.key}|${now.ts}`}>
          <PixelIcon icon={now.icon} tone={now.tone} size={20} />
          <span className="star-now-text">{line(tr, now)}</span>
          {now.quote ? <Quote quote={now.quote} className="star-now-quote" /> : null}
        </div>
        {view.recent.length ? (
          <ol className="star-recent" aria-label={tr.t('ui.director.card.recent')}>
            {view.recent.map((a, i) => (
              <li key={`${a.key}|${a.ts}`} style={{ opacity: 0.85 - i * 0.22 }}>
                <PixelIcon icon={a.icon} tone={a.tone} size={12} />
                {line(tr, a)}
              </li>
            ))}
          </ol>
        ) : null}
        {profile?.bio ? (
          <p className="star-bio">
            <Quote quote={{ text: profile.bio.text, lang: profile.bio.lang }} />
          </p>
        ) : null}
      </div>
    </section>
  );
}
