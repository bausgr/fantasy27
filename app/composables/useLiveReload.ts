// Re-reads data while games are on: every 60 s with the tab visible, and when the tab comes back. Browser only.
import { onBeforeUnmount, onMounted } from 'vue';

export const LIVE_RELOAD_MS = 60_000;

/** Calls `load` each time while `due` says the data can still change. The first load is the page's own. */
export function useLiveReload(load: () => unknown, due: () => boolean) {
  let timer: ReturnType<typeof setInterval> | undefined;
  function check() {
    if (document.visibilityState === 'visible' && due()) void load();
  }

  onMounted(() => {
    timer = setInterval(check, LIVE_RELOAD_MS);
    document.addEventListener('visibilitychange', check);
  });
  onBeforeUnmount(() => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', check);
  });
}
