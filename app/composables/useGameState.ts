// The game state behind the status strip and the home hero. One copy for the whole page: loaded on mount,
// refetched every 60 s while the tab is visible, when the tab comes back, and when a countdown reaches zero.
// Browser only (onMounted), so the module-level state is never filled on the server.
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { apiRequest } from '~/composables/useApi';
import type { GameState } from '~/types/api';

export const GAME_STATE_REFRESH_MS = 60_000;

const state = ref<GameState | null>(null);
/** True once the first answer (or failure) came in. */
const loaded = ref(false);
const failed = ref(false);
let users = 0;
let timer: ReturnType<typeof setInterval> | undefined;
let inflight: Promise<void> | undefined;

function refresh(): Promise<void> {
  inflight ??= apiRequest<GameState>('/api/public/game-state')
    .then((next) => {
      state.value = next;
      failed.value = false;
    })
    .catch(() => {
      failed.value = true;
    })
    .finally(() => {
      loaded.value = true;
      inflight = undefined;
    });
  return inflight;
}

const visible = () => document.visibilityState === 'visible';
function onVisibility() {
  if (visible()) void refresh();
}

function start() {
  void refresh();
  timer = setInterval(() => {
    if (visible()) void refresh();
  }, GAME_STATE_REFRESH_MS);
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

/** Tests only: forget the shared state. */
export function resetGameState() {
  stop();
  users = 0;
  state.value = null;
  loaded.value = false;
  failed.value = false;
  inflight = undefined;
}
