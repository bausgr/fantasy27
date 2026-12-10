import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { blankToUndefined, dateOnly, idParam, listQuery, optionalDateTime, optionalHttpUrl, optionalUrl, pageInfo } from '../src/lib/http.js';

describe('listQuery', () => {
  it('applies defaults and drops an empty search', () => {
    expect(listQuery.parse({ search: '  ' })).toEqual({ search: undefined, page: 1, pageSize: 10 });
  });

  it('coerces query-string numbers and enforces bounds', () => {
    expect(listQuery.parse({ page: '3', pageSize: '25' })).toMatchObject({ page: 3, pageSize: 25 });
    expect(listQuery.safeParse({ pageSize: '1000' }).success).toBe(false);
    expect(listQuery.safeParse({ page: '0' }).success).toBe(false);
  });
});

describe('idParam', () => {
  it('accepts positive integers only', () => {
    expect(idParam.parse('7')).toBe(7);
    for (const bad of ['0', '-1', '1.5', 'abc']) expect(idParam.safeParse(bad).success).toBe(false);
  });
});

describe('blankToUndefined', () => {
  it('keeps blank form fields from becoming 0', () => {
    const price = z.preprocess(blankToUndefined, z.coerce.number());
    expect(price.safeParse('').success).toBe(false);
    expect(price.parse('19.99')).toBe(19.99);
    expect(price.parse('0')).toBe(0);
  });
});

describe('pageInfo', () => {
  it('computes page count, with at least one page', () => {
    expect(pageInfo(42, 2, 10)).toEqual({ total: 42, page: 2, pageSize: 10, pages: 5 });
    expect(pageInfo(0, 1, 10).pages).toBe(1);
  });
});

describe('dates', () => {
  it('rejects impossible calendar dates instead of rolling them over', () => {
    expect(dateOnly.parse('2028-02-29').toISOString()).toBe('2028-02-29T00:00:00.000Z');
    expect(dateOnly.safeParse('2026-02-31').success).toBe(false);
    expect(optionalDateTime.safeParse('2026-02-31T10:00').success).toBe(false);
    expect(optionalDateTime.safeParse('2026-12-10T19:15:00Z').success).toBe(true);
  });
});

describe('links', () => {
  it('optionalUrl allows http(s) and plain host names, never other schemes or slash-led values', () => {
    for (const ok of ['https://club.com', 'http://club.com/x', 'www.club.com', '']) expect(optionalUrl().safeParse(ok).success, ok).toBe(true);
    for (const bad of ['//evil.example', String.raw`/\evil.example`, String.raw`\\evil`, 'javascript:alert(1)', 'data:text/html,x']) {
      expect(optionalUrl().safeParse(bad).success, bad).toBe(false);
    }
  });

  it('optionalHttpUrl needs a full http(s) link', () => {
    expect(optionalHttpUrl().safeParse('https://sponsor.example/path').success).toBe(true);
    expect(optionalHttpUrl().safeParse('www.sponsor.example').success).toBe(false);
    expect(optionalHttpUrl().safeParse('https:///x').success).toBe(false);
  });
});
