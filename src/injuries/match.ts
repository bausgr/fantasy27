// Matching the report to our data (pure; tests in tests/injuries.test.ts).
// Clubs: the page's club slug through a fixed map (the source's slugs follow sponsor names), else the heading
// compared with our club names. Players, within the club: a hand-made alias, then the full name, then first initial
// + surname ("D. Karutasu"), then one surname inside the other (as SQL ILIKE '%surname%'). A first name or initial
// on the page must always agree with ours; only a bare surname matches on the surname alone (Chris, 2026-12-17).
// Jr/II/III/IV suffixes are ignored.

/** basketnews club slug → our club code (E2026). A slug missing here falls back to the name match. */
export const CLUB_SLUGS: Readonly<Record<string, string>> = {
  'anadolu-efes-istanbul': 'IST',
  'armani-olimpia-milan': 'MIL',
  'barça': 'BAR',
  barca: 'BAR',
  'besiktas-istanbul': 'BES',
  'crvena-zvezda-meridianbet': 'RED',
  'dubai-basketball': 'DUB',
  'fc-bayern-munich': 'MUN',
  'fenerbahce-beko-istanbul': 'ULK',
  'hapoel-ibi-tel-aviv': 'HTA',
  'kosner-baskonia': 'BAS',
  'ldlc-asvel-villeurbanne': 'ASV',
  'maccabi-rapyd-tel-aviv': 'TEL',
  olympiacos: 'OLY',
  panathinaikos: 'PAN',
  'paris-basketball': 'PRS',
  'partizan-mozzart-bet': 'PAR',
  'real-madrid': 'MAD',
  'valencia-basket': 'PAM',
  'virtus-bologna': 'VIR',
  'zalgiris-kaunas': 'ZAL',
};

const SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv']);

/** Lower case, no accents, letters and digits only, single spaces, no Jr/II/III/IV suffix. */
export function normalizeName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter((word, i) => word !== '' && !(i > 0 && SUFFIXES.has(word)))
    .join(' ');
}

export interface MatchClub {
  code: string;
  name: string;
  shortName: string | null;
}

export function matchClub(slug: string, heading: string, clubs: readonly MatchClub[]): string | null {
  const bySlug = CLUB_SLUGS[slug.toLowerCase()];
  if (bySlug && clubs.some((c) => c.code === bySlug)) return bySlug;
  const head = normalizeName(heading);
  if (head === '') return null;
  const exact = clubs.find((c) => normalizeName(c.name) === head || (c.shortName && normalizeName(c.shortName) === head));
  if (exact) return exact.code;
  // "Fenerbahce Beko Istanbul" vs "Fenerbahce Tarfin Istanbul": the short name inside the heading, if only one fits.
  const partial = clubs.filter((c) => c.shortName && ` ${head} `.includes(` ${normalizeName(c.shortName)} `));
  return partial.length === 1 ? partial[0]!.code : null;
}

export interface MatchPlayer {
  id: number;
  club: string;
  /** As stored: "SURNAME, FIRST" (elg_players.name). */
  name: string;
}

/** "SMITH JR, NICK" → { first: 'nick', surname: 'smith' } (normalised). */
function splitStored(name: string): { first: string; surname: string } {
  const [surname = '', first = ''] = name.split(',');
  return { first: normalizeName(first), surname: normalizeName(surname) };
}

/** "Nick Smith Jr." → first word, the rest. A single word is a bare surname (no first name or initial). */
function splitReport(name: string): { first: string; surname: string } {
  const words = normalizeName(name).split(' ').filter(Boolean);
  if (words.length === 1) return { first: '', surname: words[0]! };
  return { first: words[0] ?? '', surname: words.slice(1).join(' ') };
}

export type MatchedBy = 'alias' | 'name' | 'initial' | 'surname' | 'contains';

/**
 * First names that mean the same player: the report uses the given name, the EuroLeague feed the one he plays under
 * (Chris, 2026-12-17: "Aleksandr Vezenkov" is our "VEZENKOV, SASHA", "Gabriel Lundberg" our "LUNDBERG, IFFE").
 * Normalised names; add a pair when the admin page shows a miss like these. Used in the full-name and initial steps.
 */
export const SAME_FIRST_NAMES: readonly (readonly string[])[] = [
  ['aleksandr', 'sasha'],
  ['gabriel', 'iffe'],
];

/** A first name and the ones that mean the same. */
function firstNames(first: string): readonly string[] {
  return SAME_FIRST_NAMES.find((group) => group.includes(first)) ?? [first];
}

/**
 * The game player a report row means, within its club, or null (listed for the admin to match by hand).
 * `aliases`: name key (normalizeName of the report name) → player id, for this club.
 */
export function matchPlayer(
  reportName: string,
  club: string,
  players: readonly MatchPlayer[],
  aliases: ReadonlyMap<string, number> = new Map(),
): { playerId: number; by: MatchedBy } | null {
  const key = normalizeName(reportName);
  const alias = aliases.get(key);
  if (alias !== undefined) return { playerId: alias, by: 'alias' };
  const own = players.filter((p) => p.club === club).map((p) => ({ id: p.id, ...splitStored(p.name) }));
  const unique = (list: typeof own) => (list.length === 1 ? list[0]!.id : null);
  const report = splitReport(reportName);
  if (report.surname === '') return null;

  const sameFirst = (p: { first: string }) => firstNames(report.first).includes(p.first);
  const full = unique(own.filter((p) => `${p.first} ${p.surname}` === key || (p.surname === report.surname && sameFirst(p))));
  if (full !== null) return { playerId: full, by: 'name' };
  // A first name or initial on the page must agree with ours in every surname step (Chris, 2026-12-17: "K.
  // Papapetrou" is not our only Papapetrou "I."). Only a bare surname may match on the surname alone.
  const bare = report.first === '';
  const initials = (first: string) => firstNames(first).map((n) => n.charAt(0));
  const sameInitial = (p: { first: string }) => bare || initials(p.first).some((i) => initials(report.first).includes(i));
  const exact = unique(own.filter((p) => p.surname === report.surname && sameInitial(p)));
  if (exact !== null) return { playerId: exact, by: bare ? 'surname' : 'initial' };

  // Spellings differ ("Dossou-Yovo" / "Yovo", a second surname on one side): one surname inside the other, as SQL
  // name ILIKE '%surname%' both ways, on the normalised names without spaces ("Mc Kissic" = "McKissic"), only for
  // surnames of MIN_CONTAINS+ letters, with the same initial rule. Still per club, so the same surname at another club
  // never clashes; more than one fit leaves the row unmatched for the admin page.
  const flat = (s: string) => s.replace(/ /g, '');
  const contains = (a: string, b: string) => flat(b).length >= MIN_CONTAINS && flat(a).includes(flat(b));
  const fits = own.filter((p) => p.surname !== '' && (contains(p.surname, report.surname) || contains(report.surname, p.surname)));
  const loose = unique(fits.filter(sameInitial));
  if (loose !== null) return { playerId: loose, by: 'contains' };
  return null;
}

/** Shortest surname the "contains" step accepts (shorter ones match too much). */
const MIN_CONTAINS = 4;
