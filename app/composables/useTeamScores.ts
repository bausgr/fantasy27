// The own team's Turn and Round scores (GET /api/userteams/:id/scores). While a Turn is locked the points are live:
// re-read every 60 s while the tab is visible and when it comes back, so they update in place. Browser only.
import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import type { TeamScores } from '@shared/userteams';
import { apiRequest } from '~/composables/useApi';

export const SCORES_REFRESH_MS = 60_000;

export function useTeamScores(teamId: () => number) {
  const scores = shallowRef<TeamScores | null>(null);
  const error = ref('');
  let timer: ReturnType<typeof setInterval> | undefined;

  async function load() {
    try {
      scores.value = await apiRequest<TeamScores>(`/api/userteams/${teamId()}/scores`);
      error.value = '';
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'The scores could not be loaded.';
    }
  }

  const visible = () => document.visibilityState === 'visible';
  const live = () => scores.value?.current?.live === true;
  function onVisibility() {
    if (visible() && live()) void load();
  }

  onMounted(() => {
    timer = setInterval(() => {
      if (visible() && live()) void load();
    }, SCORES_REFRESH_MS);
    document.addEventListener('visibilitychange', onVisibility);
  });
  onBeforeUnmount(() => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisibility);
  });

  return { scores, error, load };
}
