import { onMounted, ref } from 'vue';
import { apiRequest } from '~/composables/useApi';
import type { PublicTeam } from '~/types/api';

/** Whether the Google button is offered (the server has an OAuth client). Loaded in the browser. */
export function useGoogleSignIn() {
  const enabled = ref(false);
  onMounted(async () => {
    try {
      enabled.value = (await apiRequest<{ googleSignIn: boolean }>('/api/public/config')).googleSignIn;
    } catch {
      enabled.value = false;
    }
  });
  return enabled;
}

/** Current-season teams for the favourite-team select, plus an error message if they could not be loaded. */
export function useSeasonTeams() {
  const teams = ref<PublicTeam[]>([]);
  const error = ref('');
  onMounted(async () => {
    try {
      teams.value = (await apiRequest<{ items: PublicTeam[] }>('/api/public/teams')).items;
    } catch {
      error.value = 'The team list could not be loaded. Reload the page to try again.';
    }
  });
  return { teams, error };
}
