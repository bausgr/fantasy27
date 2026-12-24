import { z } from 'zod';

/** Max CSV text accepted (also bounded by the 100 kb JSON body limit). */
export const MAX_CSV_LENGTH = 60_000;
const MAX_ROWS = 2_000;

/**
 * Minimal RFC 4180 parser: commas (or semicolons, picked from the header line), double-quoted fields with "" escapes,
 * CRLF or LF line ends. Blank lines are skipped. Returns rows with their 1-based line number.
 */
export function parseCsv(text: string): { line: number; cells: string[] }[] {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text; // drop a byte order mark
  const firstLine = source.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = firstLine.includes(';') && !firstLine.includes(',') ? ';' : ',';
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let rowLine = 1;
  const endRow = () => {
    cells.push(cell);
    if (cells.some((value) => value.trim() !== '')) rows.push({ line: rowLine, cells: cells.map((value) => value.trim()) });
    cells = [];
    cell = '';
  };
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') quoted = false;
      else {
        if (char === '\n') line++;
        cell += char;
      }
    } else if (char === '"' && cell.trim() === '') {
      cell = '';
      quoted = true;
    } else if (char === delimiter) {
      cells.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i++;
      endRow();
      line++;
      rowLine = line;
    } else cell += char;
  }
  if (cell !== '' || cells.length > 0) endRow();
  return rows;
}

/** One credit value: 0.1–99.9, at most one decimal (numeric(4,1)). Accepts a decimal comma. */
export const creditValue = z.preprocess(
  (v) => (typeof v === 'string' ? v.trim().replace(',', '.') : v),
  z.coerce
    .number({ error: 'Enter a number.' })
    .min(0.1, 'Must be at least 0.1.')
    .max(99.9, 'Must be at most 99.9.')
    .refine((n) => Math.abs(Math.round(n * 10) - n * 10) < 1e-9, 'Use at most one decimal.'),
);

export type InitialValueRow =
  | { line: number; kind: 'code'; playerCode: string; value: number }
  | { line: number; kind: 'name'; name: string; teamCode: string; value: number };

export interface RowProblem {
  line: number;
  text: string;
  reason: string;
}

const normalizeHeader = (value: string) => value.toLowerCase().replace(/[\s-]+/g, '_');

/**
 * Reads the initial-values CSV. The header picks the format:
 * `player_code,initial_value` or `name,team_code,initial_value`.
 */
export function parseInitialValues(text: string): { rows: InitialValueRow[]; problems: RowProblem[]; format: 'code' | 'name' } {
  if (text.length > MAX_CSV_LENGTH) throw new Error('The CSV is too long (max 60,000 characters).');
  const [header, ...body] = parseCsv(text);
  if (!header) throw new Error('The CSV is empty.');
  if (body.length > MAX_ROWS) throw new Error(`Too many rows (max ${MAX_ROWS}).`);
  const columns = header.cells.map(normalizeHeader);
  const valueAt = columns.indexOf('initial_value');
  const codeAt = columns.indexOf('player_code');
  const nameAt = columns.indexOf('name');
  const teamAt = columns.indexOf('team_code');
  if (valueAt < 0 || (codeAt < 0 && (nameAt < 0 || teamAt < 0))) {
    throw new Error('Header must be "player_code,initial_value" or "name,team_code,initial_value".');
  }
  const format = codeAt >= 0 ? 'code' : 'name';
  const rows: InitialValueRow[] = [];
  const problems: RowProblem[] = [];
  for (const { line, cells } of body) {
    const text = cells.join(',');
    const value = creditValue.safeParse(cells[valueAt] ?? '');
    if (!value.success) {
      problems.push({ line, text, reason: `initial_value: ${value.error.issues[0]?.message ?? 'invalid'}` });
      continue;
    }
    if (format === 'code') {
      const playerCode = (cells[codeAt] ?? '').toUpperCase();
      if (!/^[A-Z0-9]{1,20}$/.test(playerCode)) problems.push({ line, text, reason: 'player_code is missing or invalid.' });
      else rows.push({ line, kind: 'code', playerCode, value: value.data });
    } else {
      const name = cells[nameAt] ?? '';
      const teamCode = (cells[teamAt] ?? '').toUpperCase();
      if (name === '' || name.length > 120) problems.push({ line, text, reason: 'name is missing or too long.' });
      else if (!/^[A-Z0-9]{2,5}$/.test(teamCode)) problems.push({ line, text, reason: 'team_code is missing or invalid.' });
      else rows.push({ line, kind: 'name', name, teamCode, value: value.data });
    }
  }
  return { rows, problems, format };
}

/** Name key for matching: accents, case, punctuation and word order don't matter ("LLULL, SERGIO" = "Sergio Llull"). */
export function nameKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(' ');
}

export interface MatchCandidate {
  id: number;
  playerCode: string;
  teamCode: string;
  /** The club's TV code, accepted in `team_code` too (the panel shows it). */
  teamTag?: string;
  name: string;
  initialValue: number | null;
}

export interface ValueChange {
  line: number;
  playerId: number;
  playerCode: string;
  name: string;
  teamCode: string;
  current: number | null;
  next: number;
  changed: boolean;
}

export interface ImportPreview {
  format: 'code' | 'name';
  matched: ValueChange[];
  unmatched: RowProblem[];
  changes: number;
}

/** Matches parsed rows to the season's game players. A player listed twice keeps the first row. */
export function matchInitialValues(parsed: ReturnType<typeof parseInitialValues>, candidates: MatchCandidate[]): ImportPreview {
  const byCode = new Map(candidates.map((c) => [c.playerCode, c]));
  const byName = new Map<string, MatchCandidate[]>();
  const teamCodes = new Set(candidates.map((c) => c.teamCode));
  for (const candidate of candidates) {
    const tag = candidate.teamTag?.toUpperCase();
    // A TV code that is another club's code means that other club.
    const clubs = tag && !teamCodes.has(tag) ? [candidate.teamCode, tag] : [candidate.teamCode];
    for (const club of clubs) {
      const key = `${nameKey(candidate.name)}|${club}`;
      byName.set(key, [...(byName.get(key) ?? []), candidate]);
    }
  }
  const matched: ValueChange[] = [];
  const unmatched: RowProblem[] = [...parsed.problems];
  const seen = new Set<number>();
  for (const row of parsed.rows) {
    const text = row.kind === 'code' ? `${row.playerCode},${row.value}` : `${row.name},${row.teamCode},${row.value}`;
    let candidate: MatchCandidate | undefined;
    if (row.kind === 'code') {
      candidate = byCode.get(row.playerCode);
      if (!candidate) {
        unmatched.push({ line: row.line, text, reason: 'No game player with this code this season.' });
        continue;
      }
    } else {
      const found = byName.get(`${nameKey(row.name)}|${row.teamCode}`) ?? [];
      if (found.length !== 1) {
        unmatched.push({ line: row.line, text, reason: found.length === 0 ? 'No game player with this name in this team.' : 'More than one player matches.' });
        continue;
      }
      candidate = found[0]!;
    }
    if (seen.has(candidate.id)) {
      unmatched.push({ line: row.line, text, reason: 'This player is already listed on an earlier line.' });
      continue;
    }
    seen.add(candidate.id);
    matched.push({
      line: row.line,
      playerId: candidate.id,
      playerCode: candidate.playerCode,
      name: candidate.name,
      teamCode: candidate.teamCode,
      current: candidate.initialValue,
      next: row.value,
      changed: candidate.initialValue !== row.value,
    });
  }
  unmatched.sort((a, b) => a.line - b.line);
  return { format: parsed.format, matched, unmatched, changes: matched.filter((m) => m.changed).length };
}
