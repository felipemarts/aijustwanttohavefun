import { describe, expect, it } from 'vitest';
import { parseConfig, PLAYER_DOWNLOAD_URL } from './config';

describe('stream promo switches', () => {
  it('is off unless ?promo=1', () => {
    expect(parseConfig('', false).promo).toBeNull();
    expect(parseConfig('?promo=0', false).promo).toBeNull();
  });

  it('defaults to every 6 minutes for 25 s, in English and Portuguese', () => {
    expect(parseConfig('?promo=1', false).promo).toEqual({ every: 360, for: 25, langs: ['en', 'pt-BR'] });
  });

  it('clamps the timings and keeps at most two known languages', () => {
    expect(parseConfig('?promo=1&promoEvery=5&promoFor=9999&promoLangs=ja,xx,ja,fr,es', false).promo).toEqual(
      {
        every: 60,
        for: 600,
        langs: ['ja', 'fr'],
      },
    );
    expect(parseConfig('?promo=1&promoLangs=klingon', false).promo?.langs).toEqual(['en', 'pt-BR']);
  });

  it('never takes the download link from the URL', () => {
    expect(JSON.stringify(parseConfig('?promo=1&download=https://evil.example', false))).not.toContain(
      'evil',
    );
    expect(PLAYER_DOWNLOAD_URL).toMatch(/^https:\/\/[a-z0-9-]+\.itch\.io\//);
  });
});

describe('stream sound switch', () => {
  it('is off unless ?sound=1', () => {
    expect(parseConfig('', false).sound).toBe(false);
    expect(parseConfig('?sound=yes', false).sound).toBe(false);
    expect(parseConfig('?promo=1&sound=1', false).sound).toBe(true);
  });
});

describe('director stay switch', () => {
  it('is off by default and clamped to 12..300 seconds', () => {
    expect(parseConfig('', false).stay).toBeNull();
    expect(parseConfig('?stay=40', false).stay).toBe(40);
    expect(parseConfig('?stay=2', false).stay).toBe(12);
    expect(parseConfig('?stay=9999', false).stay).toBe(300);
  });
});
