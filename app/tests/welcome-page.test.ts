import { render, screen } from '@testing-library/vue';
import { createPinia, setActivePinia } from 'pinia';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import CourtLines from '~/components/CourtLines.vue';
import StatusNote from '~/components/StatusNote.vue';
import WelcomePage from '~/pages/welcome.vue';
import { useSessionStore } from '~/stores/session';

// Nuxt helpers the page uses; the Nuxt runtime isn't loaded in these tests.
beforeAll(() => {
  vi.stubGlobal('definePageMeta', () => {});
  vi.stubGlobal('useHead', () => {});
  vi.stubGlobal('useRoute', () => ({ query: {} }));
});
afterAll(() => vi.unstubAllGlobals());

describe('welcome page', () => {
  it('says which account is signed in and leads to the team', () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    useSessionStore().signedIn({ id: 5, name: 'Nikos Galis', email: 'nikos@example.com', role: 'USER' });
    render(WelcomePage, { global: { plugins: [pinia], components: { CourtLines, StatusNote } } });

    expect(screen.getByText(/Signed in as/).textContent).toContain('nikos@example.com');
    // /team opens Create team for a player who has none yet.
    expect(screen.getByRole('link', { name: 'My team' }).getAttribute('href')).toBe('/team');
    expect(screen.queryByText(/upcoming update/)).toBeNull();
  });
});
