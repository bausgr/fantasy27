// Labels and formatting for the app shell. Times are shown in the browser's time zone.
import type { GameStatus } from '~/types/api';

export const STATUS_LABEL: Record<GameStatus, string> = {
  TRADES_OPEN: 'Trades open',
  GAME_LOCKED: 'Live games',
  CHECK_LIVE_SCORES: 'Check results',
  SUBS_OPEN: 'Substitutions open',
};

/** Shorter labels for phones (the full label stays for screen readers). */
export const STATUS_SHORT: Record<GameStatus, string> = {
  TRADES_OPEN: 'Trades',
  GAME_LOCKED: 'Live',
  CHECK_LIVE_SCORES: 'Results',
  SUBS_OPEN: 'Subs',
};

/** The strip colours: green, red, amber, yellow. */
export const STATUS_TONE: Record<GameStatus, string> = {
  TRADES_OPEN: 'bg-[#7fd88f] text-[#0d2414]',
  GAME_LOCKED: 'bg-[#c9302c] text-white',
  CHECK_LIVE_SCORES: 'bg-[#5a4011] text-[#ffe3a3]',
  SUBS_OPEN: 'bg-[#f2d13c] text-[#2a1c00]',
};

/** The status as coloured text on a dark panel. */
export const STATUS_TEXT: Record<GameStatus, string> = {
  TRADES_OPEN: 'text-[#7fd88f]',
  GAME_LOCKED: 'text-[#ff8a80]',
  CHECK_LIVE_SCORES: 'text-[#ffe3a3]',
  SUBS_OPEN: 'text-[#f2d13c]',
};

/** Live games and Check results: no team changes of any kind. */
export const isReadOnlyStatus = (status: GameStatus | null | undefined): boolean => status === 'GAME_LOCKED' || status === 'CHECK_LIVE_SCORES';

/** "1,284.5" (scores) and "61,594" (ranks). */
export const formatScore = (n: number) => n.toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const formatRank = (n: number) => n.toLocaleString('en-GB');

export interface CountdownParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

export function countdownParts(ms: number): CountdownParts {
  const total = Math.max(0, Math.floor(ms / 1000));
  return {
    days: Math.floor(total / 86_400),
    hours: Math.floor((total % 86_400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The numbers to show, with their letters: days, hours and minutes only when they aren't 0, the seconds always. */
export function countdownUnits(p: CountdownParts): { value: string; letter: string }[] {
  const units = [
    { n: p.days, letter: 'd' },
    { n: p.hours, letter: 'h' },
    { n: p.minutes, letter: 'm' },
    { n: p.seconds, letter: 's' },
  ].filter((u) => u.n > 0 || u.letter === 's');
  return units.map((u, i) => ({ value: i === 0 ? String(u.n) : pad(u.n), letter: u.letter }));
}

/** "1d 04h 13m 05s", "5h 03s". */
export function countdownText(p: CountdownParts): string {
  return countdownUnits(p).map((u) => u.value + u.letter).join(' ');
}

const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** For screen readers, to the minute: "1 day 4 hours 13 minutes", "less than a minute". */
export function countdownWords(p: CountdownParts): string {
  const words = [p.days && unit(p.days, 'day'), p.hours && unit(p.hours, 'hour'), p.minutes && unit(p.minutes, 'minute')].filter(Boolean);
  return words.length ? words.join(' ') : 'less than a minute';
}

/** "Sat 12 Dec" for a YYYY-MM-DD date (no time zone shift) or an instant. */
export function formatDay(value: string, options: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }): string {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00`) : new Date(value);
  return date.toLocaleDateString('en-GB', options);
}

/** "19:45" in the browser's time zone. */
export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

/** 1 → "1st", 2 → "2nd", 11 → "11th". */
export function ordinal(n: number): string {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${suffix}`;
}

/** A prize's place: "1st", or "4th–10th" for a range. */
export function placeLabel(rankFrom: number, rankTo: number): string {
  return rankFrom === rankTo ? ordinal(rankFrom) : `${ordinal(rankFrom)}–${ordinal(rankTo)}`;
}

/** Only http(s) links leave the app (the API checks too). */
export const isHttpUrl = (url: string | null | undefined): url is string => !!url && /^https?:\/\//i.test(url);
