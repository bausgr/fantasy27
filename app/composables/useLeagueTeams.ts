// The own teams that can join or create a league (saved at least once), and the one chosen. Browser only.
import { computed, onMounted, ref } from 'vue';
import { useSessionStore } from '~/stores/session';
import { useUserteamsStore } from '~/stores/userteams';

/** The team id in ?team=, or null. */
export function teamInQuery(value: unknown): number | null {
  const id = typeof value === 'string' ? Number(value) : NaN;
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** `preferred`: the team the player came from. */
export function useLeagueTeams(preferred: () => number | null = () => null) {
  const session = useSessionStore();
  const store = useUserteamsStore();
  /** True once it is known who is signed in and which teams they have. */
  const ready = ref(false);
  const picked = ref<number | null>(null);

  const teams = computed(() => (session.user ? store.teams.filter((t) => t.saved) : []));
  /** A team that was created but never saved: it has to be finished first. */
  const unfinished = computed(() => (session.user ? (store.teams.find((t) => !t.saved) ?? null) : null));
  const teamId = computed<number | null>({
    get: () => [picked.value, preferred()].find((id) => teams.value.some((t) => t.id === id)) ?? teams.value[0]?.id ?? null,
    set: (id) => (picked.value = id),
  });
  const team = computed(() => teams.value.find((t) => t.id === teamId.value) ?? null);

  async function load() {
    if (await session.load()) {
      const list = await store.load();
      // The list may be older than the team's first save.
      if (list?.items.some((t) => !t.saved)) await store.load(true);
    }
    ready.value = true;
  }
  onMounted(load);

  return { teams, unfinished, teamId, team, ready };
}
