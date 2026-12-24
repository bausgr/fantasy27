/* eslint-disable vue/one-component-per-file -- each test mounts its own small host component for a composable */
import { cleanup, render, screen } from '@testing-library/vue';
import { delay, http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick, ref } from 'vue';
import { useCountdown } from '~/composables/useCountdown';
import { GAME_STATE_REFRESH_MS, resetGameState, SIMULATION_REFRESH_MS, useGameMoved, useGameState } from '~/composables/useGameState';
import { usePublicContent } from '~/composables/usePublicContent';
import { server, url } from './setup';

const flush = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

describe('usePublicContent', () => {
  const Host = defineComponent({
    props: { path: { type: String, required: true } },
    setup(props) {
      const { data, loading, error, notFound } = usePublicContent<{ name: string }>(() => props.path);
      return () =>
        h('p', { 'data-testid': 'out' }, loading.value ? 'loading' : notFound.value ? 'not found' : error.value || (data.value?.name ?? 'empty'));
    },
  });

  it('keeps the answer to the latest path when an older request answers last', async () => {
    server.use(
      http.get(url('/api/public/slow'), async () => {
        await delay(60);
        return HttpResponse.json({ name: 'slow' });
      }),
      http.get(url('/api/public/fast'), () => HttpResponse.json({ name: 'fast' })),
    );
    const { rerender } = render(Host, { props: { path: '/api/public/slow' } });
    await rerender({ path: '/api/public/fast' });

    await vi.waitFor(() => expect(screen.getByTestId('out').textContent).toBe('fast'));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.getByTestId('out').textContent).toBe('fast');
  });

  it('tells a 404 from other failures', async () => {
    server.use(
      http.get(url('/api/public/missing'), () => HttpResponse.json({ error: 'Not found.' }, { status: 404 })),
      http.get(url('/api/public/broken'), () => HttpResponse.json({ error: 'Oops.' }, { status: 500 })),
    );
    render(Host, { props: { path: '/api/public/missing' } });
    expect(await screen.findByText('not found')).toBeTruthy();

    render(Host, { props: { path: '/api/public/broken' } });
    expect(await screen.findByText(/could not be loaded/)).toBeTruthy();
  });
});

describe('useGameState', () => {
  let calls = 0;
  let visibility: DocumentVisibilityState = 'visible';
  const Host = defineComponent({
    setup() {
      const { state } = useGameState();
      return () => h('p', state.value?.status ?? 'none');
    },
  });

  beforeEach(() => {
    calls = 0;
    visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    server.use(
      http.get(url('/api/public/game-state'), () => {
        calls += 1;
        return HttpResponse.json({ status: 'TRADES_OPEN', statusChangedAt: null, round: null, turn: null, firstGame: null, sponsor: null });
      }),
    );
  });
  afterEach(() => {
    cleanup(); // unmount before the shared state is reset
    resetGameState();
    vi.useRealTimers();
  });

  it('loads once for every user on the page, refreshes while visible and stops when no one uses it', async () => {
    const first = render(Host);
    const second = render(Host);
    await flush();
    expect(calls).toBe(1);
    expect(screen.getAllByText('TRADES_OPEN')).toHaveLength(2);

    vi.advanceTimersByTime(GAME_STATE_REFRESH_MS);
    await flush();
    expect(calls).toBe(2);

    visibility = 'hidden';
    vi.advanceTimersByTime(GAME_STATE_REFRESH_MS);
    await flush();
    expect(calls).toBe(2);

    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(calls).toBe(3);

    first.unmount();
    vi.advanceTimersByTime(GAME_STATE_REFRESH_MS);
    await flush();
    expect(calls).toBe(4);

    second.unmount();
    vi.advanceTimersByTime(GAME_STATE_REFRESH_MS * 3);
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(calls).toBe(4);
  });

  it('reads again after a request that was running when the tab came back, so the new status shows at once', async () => {
    let release: (() => void) | undefined;
    let status = 'TRADES_OPEN';
    server.use(
      http.get(url('/api/public/game-state'), async () => {
        calls += 1;
        const answer = status; // the status when the request reached the server
        if (calls === 1) await new Promise<void>((resolve) => (release = resolve));
        return HttpResponse.json({ status: answer, statusChangedAt: null, round: null, turn: null, firstGame: null, sponsor: null });
      }),
    );
    render(Host);
    await vi.waitFor(() => expect(release).toBeDefined());
    // The lock happens while the first request is still on its way; the tab comes back twice meanwhile.
    status = 'GAME_LOCKED';
    document.dispatchEvent(new Event('visibilitychange'));
    document.dispatchEvent(new Event('visibilitychange'));
    release!();
    expect(await screen.findByText('GAME_LOCKED')).toBeTruthy();
    expect(calls).toBe(2); // one extra read, not one per call
  });

  it('reads the state every 5 s during a season simulation, and every 60 s again after it', async () => {
    let simulation = true;
    server.use(
      http.get(url('/api/public/game-state'), () => {
        calls += 1;
        return HttpResponse.json({ status: 'TRADES_OPEN', statusChangedAt: null, round: null, turn: null, firstGame: null, sponsor: null, ...(simulation && { simulation: true }) });
      }),
    );
    const host = render(Host);
    await flush();
    expect(calls).toBe(1);

    simulation = false;
    vi.advanceTimersByTime(SIMULATION_REFRESH_MS);
    await flush();
    expect(calls).toBe(2);

    vi.advanceTimersByTime(SIMULATION_REFRESH_MS);
    await flush();
    expect(calls).toBe(2);
    vi.advanceTimersByTime(GAME_STATE_REFRESH_MS);
    await flush();
    expect(calls).toBe(3);

    host.unmount();
    vi.advanceTimersByTime(GAME_STATE_REFRESH_MS * 2);
    await flush();
    expect(calls).toBe(3);
  });

  it('tells a page that the game moved on, but not at the first read or while nothing changed', async () => {
    const moved = vi.fn();
    let turn = 1;
    server.use(
      http.get(url('/api/public/game-state'), () =>
        HttpResponse.json({ status: 'TRADES_OPEN', statusChangedAt: null, round: { number: 2, name: 'Round 2', turnCount: 2 }, turn: { number: turn, lockAt: null, confirmed: false }, firstGame: null, sponsor: null }),
      ),
    );
    const Page = defineComponent({
      setup() {
        useGameMoved(moved);
        return () => h('p', 'page');
      },
    });
    render(Page);
    await flush();
    vi.advanceTimersByTime(GAME_STATE_REFRESH_MS);
    await flush();
    expect(moved).not.toHaveBeenCalled();

    turn = 2;
    vi.advanceTimersByTime(GAME_STATE_REFRESH_MS);
    await flush();
    expect(moved).toHaveBeenCalledTimes(1);
  });
});

describe('useCountdown', () => {
  const NOW = new Date('2026-12-15T15:00:00Z').getTime();
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  function mount(target: () => string | null) {
    const onZero = vi.fn();
    const Host = defineComponent({
      setup() {
        const { text } = useCountdown(target, onZero);
        return () => h('p', text.value || 'none');
      },
    });
    render(Host);
    return onZero;
  }

  it('calls onZero once when it reaches zero', async () => {
    const onZero = mount(() => new Date(NOW + 1500).toISOString());
    expect(screen.getByText('0:00:01')).toBeTruthy();
    await vi.advanceTimersByTimeAsync(5000);
    expect(screen.getByText('0:00:00')).toBeTruthy();
    expect(onZero).toHaveBeenCalledTimes(1);
  });

  it('does not call onZero for a time already past, or with no target', async () => {
    const past = mount(() => new Date(NOW - 60_000).toISOString());
    const none = mount(() => null);
    await vi.advanceTimersByTimeAsync(3000);
    expect(past).not.toHaveBeenCalled();
    expect(none).not.toHaveBeenCalled();
    expect(screen.getByText('none')).toBeTruthy();
  });

  it('follows a new target', async () => {
    const target = ref<string | null>(null);
    mount(() => target.value);
    target.value = new Date(NOW + 3_600_000).toISOString();
    await nextTick();
    expect(screen.getByText('1:00:00')).toBeTruthy();
  });
});
