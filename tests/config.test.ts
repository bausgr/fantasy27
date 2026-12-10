import { describe, expect, it } from 'vitest';
import { loadConfig, seasonFromArgs } from '../src/config.js';

describe('loadConfig', () => {
  it('defaults to season E2026 and a 1000 ms delay', () => {
    expect(loadConfig({}, [])).toEqual({ seasonCode: 'E2026', requestDelayMs: 1000 });
  });

  it('lets --season override SEASON_CODE', () => {
    expect(loadConfig({ SEASON_CODE: 'E2024' }, ['--season', 'E2025']).seasonCode).toBe('E2025');
    expect(seasonFromArgs(['--season=E2023'])).toBe('E2023');
  });

  it('rejects a bad season code or delay', () => {
    expect(() => loadConfig({}, ['--season', '2025'])).toThrow();
    expect(() => loadConfig({ REQUEST_DELAY_MS: '-5' }, [])).toThrow(/REQUEST_DELAY_MS/);
  });
});
