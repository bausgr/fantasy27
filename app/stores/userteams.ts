import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import type { UserteamList } from '@shared/userteams';
import { apiRequest } from '~/composables/useApi';

/** The signed-in player's teams (nav count, home card, /team, /create-team). Loaded in the browser only. */
export const useUserteamsStore = defineStore('userteams', () => {
  const list = ref<UserteamList | null>(null);
  const error = ref('');
  let loading: Promise<UserteamList | null> | undefined;

  function load(force = false): Promise<UserteamList | null> {
    if (list.value && !force) return Promise.resolve(list.value);
    loading ??= apiRequest<UserteamList>('/api/userteams')
      .then((next) => {
        list.value = next;
        error.value = '';
        return next;
      })
      .catch((err: unknown) => {
        error.value = err instanceof Error ? err.message : 'Your teams could not be loaded.';
        return null;
      })
      .finally(() => {
        loading = undefined;
      });
    return loading;
  }

  async function create(name: string, favouriteTeamCode: string): Promise<number> {
    const { id } = await apiRequest<{ id: number }>('/api/userteams', { method: 'POST', body: { name, favouriteTeamCode } });
    await load(true);
    return id;
  }

  async function rename(id: number, name: string): Promise<void> {
    await apiRequest(`/api/userteams/${id}`, { method: 'PATCH', body: { name } });
    await load(true);
  }

  /** Deletes the team for good; `confirm` is its name as typed. */
  async function remove(id: number, confirm: string): Promise<void> {
    await apiRequest<void>(`/api/userteams/${id}`, { method: 'DELETE', body: { confirm } });
    await load(true);
  }

  /** Forget the list (sign-out). */
  function clear() {
    list.value = null;
    error.value = '';
  }

  const teams = computed(() => list.value?.items ?? []);
  const maxTeams = computed(() => list.value?.maxTeams ?? 2);
  const canCreate = computed(() => list.value !== null && teams.value.length < maxTeams.value);

  return { list, error, teams, maxTeams, canCreate, load, create, rename, remove, clear };
});
