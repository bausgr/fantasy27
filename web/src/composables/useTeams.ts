import { onMounted, ref } from 'vue';
import { api } from '@/api/client';
import type { Page, Team } from '@/api/types';

/** All teams (there are ~20) for filter and form selects. */
export function useTeams() {
  const teams = ref<Team[]>([]);
  onMounted(async () => {
    teams.value = (await api<Page<Team>>('/api/teams', { query: { pageSize: 100 } }).catch(() => null))?.items ?? [];
  });
  return teams;
}
