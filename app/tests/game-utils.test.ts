import { describe, expect, it } from 'vitest';
import { fillTokens, textBlocks } from '@shared/content';
import { isAllowedImageUrl, smallImage } from '@shared/images';
import { countdownParts, countdownText, countdownWords, isHttpUrl, ordinal, placeLabel } from '~/utils/game';
import { initials, isCurrent } from '~/utils/nav';

describe('countdown helpers', () => {
  it('splits, formats and words a time left', () => {
    const parts = countdownParts(((26 * 60 + 3) * 60 + 9) * 1000 + 999);
    expect(parts).toEqual({ days: 1, hours: 2, minutes: 3, seconds: 9 });
    expect(countdownText(parts)).toBe('1d 02h 03m 09s');
    expect(countdownWords(parts)).toBe('1 day 2 hours 3 minutes');
    expect(countdownWords(countdownParts(59_000))).toBe('less than a minute');
    expect(countdownParts(-5000)).toEqual({ days: 0, hours: 0, minutes: 0, seconds: 0 });
  });
});

describe('countdownText', () => {
  it.each([
    [{ days: 6, hours: 0, minutes: 11, seconds: 12 }, '6d 11m 12s'],
    [{ days: 0, hours: 5, minutes: 4, seconds: 3 }, '5h 04m 03s'],
    [{ days: 0, hours: 5, minutes: 0, seconds: 3 }, '5h 03s'],
    [{ days: 1, hours: 0, minutes: 0, seconds: 0 }, '1d 00s'],
    [{ days: 0, hours: 0, minutes: 0, seconds: 0 }, '0s'],
  ])('leaves out days, hours and minutes at 0, never the seconds: %o', (parts, text) => {
    expect(countdownText(parts)).toBe(text);
  });
});

describe('places and links', () => {
  it('writes places', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 101].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '101st']);
    expect(placeLabel(1, 1)).toBe('1st');
    expect(placeLabel(4, 10)).toBe('4th–10th');
  });

  it('lets only http(s) links leave the app', () => {
    expect(isHttpUrl('https://example.com')).toBe(true);
    expect(isHttpUrl('HTTP://example.com')).toBe(true);
    expect(isHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isHttpUrl(null)).toBe(false);
  });
});

describe('navigation helpers', () => {
  it('matches the current page and its sub-pages only', () => {
    expect(isCurrent('/', '/')).toBe(true);
    expect(isCurrent('/news', '/')).toBe(false);
    expect(isCurrent('/news/a-story', '/news')).toBe(true);
    expect(isCurrent('/newsletter', '/news')).toBe(false);
  });

  it('makes initials', () => {
    expect(initials('Nikos Galis')).toBe('NG');
    expect(initials('  Theo   Papaloukas  Jr ')).toBe('TJ');
    expect(initials('Diamantidis')).toBe('D');
    expect(initials('  ')).toBe('?');
  });
});

describe('Rules text', () => {
  it('fills known tokens and keeps unknown ones', () => {
    expect(fillTokens('Budget {budget}, {unknown}.', { budget: '100' })).toBe('Budget 100, {unknown}.');
  });

  it('splits blocks on blank lines and turns "- " blocks into lists', () => {
    expect(textBlocks('One\nline two\n\n- a\n- b\n\n- a\nnot a list')).toEqual([
      { kind: 'p', text: 'One line two' },
      { kind: 'list', items: ['a', 'b'] },
      { kind: 'p', text: '- a not a list' },
    ]);
  });
});

describe('image hosts', () => {
  it('allows https images on the two CDNs only', () => {
    expect(isAllowedImageUrl('https://media-cdn.cortextech.io/a.png')).toBe(true);
    expect(isAllowedImageUrl('https://media-cdn.incrowdsports.com/a.png')).toBe(true);
    expect(isAllowedImageUrl('http://media-cdn.cortextech.io/a.png')).toBe(false);
    expect(isAllowedImageUrl('https://media-cdn.cortextech.io.evil.example/a.png')).toBe(false);
    expect(isAllowedImageUrl('https://img.example.com/a.png')).toBe(false);
    expect(isAllowedImageUrl('not a url')).toBe(false);
    expect(isAllowedImageUrl(null)).toBe(false);
  });

  it('asks the two CDNs for a small version, and leaves other addresses alone', () => {
    expect(smallImage('https://media-cdn.cortextech.io/a.png')).toBe('https://media-cdn.cortextech.io/a.png?width=128&format=webp');
    expect(smallImage('https://img.example.com/a.png')).toBe('https://img.example.com/a.png');
  });
});
