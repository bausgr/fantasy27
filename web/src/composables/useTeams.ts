import { storeToRefs } from 'pinia';
import { onMounted } from 'vue';
import { useTeamsStore } from '@/stores/teams';

/** All teams for filter and form selects. */
export function useTeams() {
  const store = useTeamsStore();
  onMounted(store.load);
  return storeToRefs(store).teams;
}

/** Turns a club code into the abbreviation to show. The code itself stays the key for links, filters and forms. */
export function useClubTag() {
  const store = useTeamsStore();
  onMounted(store.load);
  return store.clubTag;
}
