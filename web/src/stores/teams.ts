import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { api } from '@/api/client';
import type { Page, Team } from '@/api/types';

/** All clubs (there are ~20), loaded once and shared by every page. */
export const useTeamsStore = defineStore('teams', () => {
  const teams = ref<Team[]>([]);
  const tags = computed(() => new Map(teams.value.map((t) => [t.code, t.tvCode || t.code])));
  let loading: Promise<void> | null = null;

  /** Fetches the list again (after a club was edited). A failed first load is tried again by the next page. */
  function reload(): Promise<void> {
    const request = api<Page<Team>>('/api/teams', { query: { pageSize: 100 } })
      .then((page) => {
        if (loading === request) teams.value = page.items;
      })
      .catch(() => {
        if (loading === request) loading = null;
      });
    loading = request;
    return request;
  }
  const load = () => loading ?? reload();

  /** The abbreviation to show for a club code: its TV code (RMB for MAD), else the code itself. */
  const clubTag = (code: string) => tags.value.get(code) ?? code;

  return { teams, load, reload, clubTag };
});
