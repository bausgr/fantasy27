// The game state behind the status strip and the home hero. One copy for the whole page: loaded on mount,
// refetched every 60 s while the tab is visible (every 5 s during a season simulation, whose Live games and Check
// results last 20 s each), when the tab comes back, and when a countdown reaches zero.
// Browser only (onMounted), so the module-level state is never filled on the server.
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { apiRequest } from '~/composables/useApi';
import type { GameState } from '~/types/api';

export const GAME_STATE_REFRESH_MS = 60_000;
export const SIMULATION_REFRESH_MS = 5_000;

const state = ref<GameState | null>(null);
/** True once the first answer (or failure) came in. */
const loaded = ref(false);
const failed = ref(false);
let users = 0;
let timer: ReturnType<typeof setInterval> | undefined;
/** How often the running timer asks. */
let every = GAME_STATE_REFRESH_MS;
let inflight: Promise<void> | undefined;
/** A refresh was asked for while a request was running: that request may predate the change, so read again. */
let again = false;

function fetchOnce(): Promise<void> {
  return apiRequest<GameState>('/api/public/game-state')
    .then((next) => {
      state.value = next;
      failed.value = false;
      setPace(next.simulation ? SIMULATION_REFRESH_MS : GAME_STATE_REFRESH_MS);
    })
    .catch(() => {
      failed.value = true;
    })
    .finally(() => {
      loaded.value = true;
    });
}

/**
 * Reads the game state. A call while a request is running doesn't start a second one at once: it queues one more
 * read after it (at most one, however many calls came in), so a tab coming back or a countdown reaching zero mid-
 * request never keeps the old status until the next 60 s refresh. The promise settles after that extra read.
 */
function refresh(): Promise<void> {
  if (inflight) {
    again = true;
    return inflight;
  }
  inflight = (async () => {
    try {
      do {
        again = false;
        await fetchOnce();
      } while (again);
    } finally {
      inflight = undefined;
    }
  })();
  return inflight;
}

const visible = () => document.visibilityState === 'visible';
function onVisibility() {
  if (visible()) void refresh();
}

function startTimer() {
  clearInterval(timer);
  timer = setInterval(() => {
    if (visible()) void refresh();
  }, every);
}

/** Changes how often the state is read; a timer that isn't running (no one uses the state) stays off. */
function setPace(ms: number) {
  if (ms === every) return;
  every = ms;
  if (timer !== undefined) startTimer();
}

function start() {
  void refresh();
  startTimer();
  document.addEventListener('visibilitychange', onVisibility);
}

function stop() {
  clearInterval(timer);
  timer = undefined;
  document.removeEventListener('visibilitychange', onVisibility);
}

export function useGameState() {
  onMounted(() => {
    if (users++ === 0) start();
  });
  onBeforeUnmount(() => {
    if (--users === 0) stop();
  });
  return { state, loaded, failed, refresh };
}

/**
 * Runs `onMoved` each time the game moves on (another status, Round or Turn) while the page is open: points, ranks and
 * games loaded before are out of date then. Not for the first state read, which the page's own load belongs to.
 */
export function useGameMoved(onMoved: () => void) {
  const { state: game } = useGameState();
  const step = () => (game.value ? `${game.value.status}|${game.value.round?.number ?? '-'}|${game.value.turn?.number ?? '-'}` : null);
  watch(step, (next, previous) => {
    if (next !== null && previous !== null) onMoved();
  });
}

/** Tests only: forget the shared state. */
export function resetGameState() {
  stop();
  every = GAME_STATE_REFRESH_MS;
  users = 0;
  state.value = null;
  loaded.value = false;
  failed.value = false;
  inflight = undefined;
  again = false;
}
