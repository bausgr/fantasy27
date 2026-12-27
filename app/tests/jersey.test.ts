// The jersey drawn instead of a photo: tag and number, tag alone, a coach's shirt, and a club without a kit of its own.
import { render } from '@testing-library/vue';
import { describe, expect, it } from 'vitest';
import ClubJersey from '~/components/team/ClubJersey.vue';
import JerseyDefs from '~/components/team/JerseyDefs.vue';
import { KITS, NEUTRAL_KIT, kitOf } from '~/utils/kits';

const texts = (el: Element) => [...el.querySelectorAll('text')].map((t) => t.textContent);

describe('ClubJersey', () => {
  it("shows the club's tag over the number, in the club's colours", () => {
    const { container } = render(ClubJersey, { props: { teamCode: 'MAD', tag: 'RMB', number: '22', size: 'court' } });
    expect(texts(container)).toEqual(['RMB', '22']);
    expect(container.querySelector(`[fill="${KITS.MAD!.main}"]`)).toBeTruthy();
    // The name is next to it, so screen readers skip it.
    expect(container.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
    // The CSP allows no inline styles.
    expect(container.querySelector('[style]')).toBeNull();
  });

  it('shows number 0, and the tag alone without a number', () => {
    expect(texts(render(ClubJersey, { props: { teamCode: 'BAR', tag: 'BAR', number: '0', size: 'md' } }).container)).toEqual(['BAR', '0']);
    expect(texts(render(ClubJersey, { props: { teamCode: 'PAR', tag: 'PAR', size: 'md' } }).container)).toEqual(['PAR']);
  });

  it('gives a coach a shirt and a tie, never a number', () => {
    const { container } = render(ClubJersey, { props: { teamCode: 'BES', tag: 'BJK', number: '5', coach: true, size: 'court' } });
    expect(texts(container)).toEqual(['BJK']);
    expect(container.querySelector(`[fill="${KITS.BES!.tie}"]`)).toBeTruthy();
  });

  it('dresses a club without a kit in grey', () => {
    expect(kitOf('NEW')).toBe(NEUTRAL_KIT);
    expect(kitOf('constructor')).toBe(NEUTRAL_KIT);
    expect(texts(render(ClubJersey, { props: { teamCode: 'NEW', tag: 'NEW', number: '7', size: 'sm' } }).container)).toEqual(['NEW', '7']);
  });

  it('finds every shape it points to in JerseyDefs', () => {
    const ids = new Set([...render(JerseyDefs).container.querySelectorAll('[id]')].map((e) => e.id));
    for (const teamCode of [...Object.keys(KITS), 'NEW']) {
      for (const coach of [false, true]) {
        const { container, unmount } = render(ClubJersey, { props: { teamCode, tag: teamCode, number: '1', coach, size: 'court' } });
        const used = [...container.innerHTML.matchAll(/url\(#([\w-]+)\)/g)].map((m) => m[1]!);
        expect(used.length).toBeGreaterThan(0);
        expect(used.filter((id) => !ids.has(id))).toEqual([]);
        unmount();
      }
    }
  });
});
