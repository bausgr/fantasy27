// The player app's AvailabilityBar draws widths with fixed Tailwind classes (no inline styles under the CSP).
// This keeps those classes in step with the bar values the server derives (AVAILABILITY_VALUE).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AVAILABILITY_VALUE } from '../src/game/rules.js';

const WIDTH: Record<string, number> = { 'w-full': 100, 'w-1/2': 50, 'w-1/4': 25, 'w-0': 0 };
const percent = (cls: string) => WIDTH[cls] ?? Number(/^w-\[(\d+)%\]$/.exec(cls)?.[1]);

describe('AvailabilityBar widths', () => {
  it('match AVAILABILITY_VALUE for every status', () => {
    const source = readFileSync(new URL('../app/components/AvailabilityBar.vue', import.meta.url), 'utf8');
    const widths = Object.fromEntries([...source.matchAll(/^\s+([A-Z_]+): \{ width: '([^']+)'/gm)].map(([, status, cls]) => [status, percent(cls!)]));
    expect(widths).toEqual(AVAILABILITY_VALUE);
  });
});
