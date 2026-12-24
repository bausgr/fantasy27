// Initial-values CSV: parsing and matching (no database).
import { describe, expect, it } from 'vitest';
import { matchInitialValues, nameKey, parseCsv, parseInitialValues, type MatchCandidate } from '../src/game/csv.js';

describe('parseCsv', () => {
  it('handles quotes, escaped quotes, CRLF, a BOM and blank lines', () => {
    const rows = parseCsv('﻿name,team\r\n"LLULL, SERGIO",MAD\r\n\r\n"say ""hi""",OLY\n');
    expect(rows).toEqual([
      { line: 1, cells: ['name', 'team'] },
      { line: 2, cells: ['LLULL, SERGIO', 'MAD'] },
      { line: 4, cells: ['say "hi"', 'OLY'] },
    ]);
  });

  it('uses semicolons when the header has no comma', () => {
    expect(parseCsv('player_code;initial_value\nP1;12,5')[1]!.cells).toEqual(['P1', '12,5']);
  });
});

describe('parseInitialValues', () => {
  it('reads the code format and reports bad rows with their line', () => {
    const parsed = parseInitialValues('player_code,initial_value\nP1,12.5\np2,7\nP3,abc\nP4,12.55\n,5');
    expect(parsed.format).toBe('code');
    expect(parsed.rows).toEqual([
      { line: 2, kind: 'code', playerCode: 'P1', value: 12.5 },
      { line: 3, kind: 'code', playerCode: 'P2', value: 7 },
    ]);
    expect(parsed.problems.map((p) => p.line)).toEqual([4, 5, 6]);
  });

  it('reads the name + team format with a decimal comma', () => {
    const parsed = parseInitialValues('Name;Team code;Initial value\nSergio Llull;mad;9,5');
    expect(parsed.rows).toEqual([{ line: 2, kind: 'name', name: 'Sergio Llull', teamCode: 'MAD', value: 9.5 }]);
  });

  it('rejects an unknown header and values out of range', () => {
    expect(() => parseInitialValues('code,value\nP1,3')).toThrow(/Header/);
    expect(parseInitialValues('player_code,initial_value\nP1,100').problems[0]!.reason).toMatch(/at most 99.9/);
    expect(parseInitialValues('player_code,initial_value\nP1,0').problems[0]!.reason).toMatch(/at least 0.1/);
  });
});

describe('matchInitialValues', () => {
  const candidates: MatchCandidate[] = [
    { id: 1, playerCode: 'P1', teamCode: 'MAD', name: 'LLULL, SERGIO', initialValue: null },
    { id: 2, playerCode: 'P2', teamCode: 'OLY', name: 'VEZENKOV, ALEKSANDAR', initialValue: 15 },
    { id: 3, playerCode: 'P3', teamCode: 'PAN', name: 'SLOUKAS, KOSTAS', initialValue: 10 },
  ];

  it('ignores accents, case, punctuation and word order in names', () => {
    expect(nameKey('LLULL, SERGIO')).toBe(nameKey('Sérgio  Llull'));
  });

  it('matches by code and by name + team, and marks changes', () => {
    const preview = matchInitialValues(parseInitialValues('player_code,initial_value\nP1,9.5\nP2,15\nP9,4'), candidates);
    expect(preview.matched.map((m) => [m.playerId, m.next, m.changed])).toEqual([
      [1, 9.5, true],
      [2, 15, false],
    ]);
    expect(preview.changes).toBe(1);
    expect(preview.unmatched).toEqual([{ line: 4, text: 'P9,4', reason: 'No game player with this code this season.' }]);

    const byName = matchInitialValues(parseInitialValues('name,team_code,initial_value\nKostas Sloukas,PAN,11\nKostas Sloukas,OLY,11'), candidates);
    expect(byName.matched.map((m) => m.playerId)).toEqual([3]);
    expect(byName.unmatched[0]!.reason).toMatch(/No game player with this name/);
  });

  it('takes the TV code as the team too, unless it is another club\'s code', () => {
    const tagged: MatchCandidate[] = [
      { ...candidates[0]!, teamTag: 'RMB' },
      { ...candidates[1]!, teamTag: 'PAN' },
      { ...candidates[2]!, teamTag: 'PAO' },
    ];
    const csv = 'name,team_code,initial_value\nSergio Llull,RMB,9\nKostas Sloukas,PAN,11\nAleksandar Vezenkov,PAN,12';
    const preview = matchInitialValues(parseInitialValues(csv), tagged);
    expect(preview.matched.map((m) => [m.playerId, m.teamCode])).toEqual([
      [1, 'MAD'],
      [3, 'PAN'],
    ]);
    expect(preview.unmatched.map((u) => u.line)).toEqual([4]);
  });

  it('keeps the first row when a player is listed twice', () => {
    const preview = matchInitialValues(parseInitialValues('player_code,initial_value\nP1,9.5\nP1,8'), candidates);
    expect(preview.matched).toHaveLength(1);
    expect(preview.unmatched[0]).toMatchObject({ line: 3, reason: expect.stringMatching(/already listed/) });
  });
});
