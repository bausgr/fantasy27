<script setup lang="ts">
// Public leagues: search, hide the full ones, join. Works signed out too; Join then leads to sign-in and back.
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue';
import type { PublicLeagueItem, PublicLeagues } from '@shared/leagues';
import JoinLeagueDialog from '~/components/leagues/JoinLeagueDialog.vue';
import LeagueHead from '~/components/leagues/LeagueHead.vue';
import LeagueIcon from '~/components/leagues/LeagueIcon.vue';
import LeaguePager from '~/components/leagues/LeaguePager.vue';
import LeagueToast from '~/components/leagues/LeagueToast.vue';
import { teamInQuery, useLeagueTeams } from '~/composables/useLeagueTeams';
import { usePublicContent } from '~/composables/usePublicContent';
import { useSessionStore } from '~/stores/session';
import { formatRank } from '~/utils/game';
import { isFull, sinceText, teamsText } from '~/utils/leagues';

definePageMeta({ layout: 'app' });
useHead({ title: 'Public leagues' });

const route = useRoute();
const session = useSessionStore();
const preferred = computed(() => teamInQuery(route.query.team));
const { team, ready } = useLeagueTeams(() => preferred.value);

const query = ref('');
const search = ref('');
const hideFull = ref(false);
const page = ref(1);
let timer: ReturnType<typeof setTimeout> | undefined;
watch(query, (q) => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    search.value = q.trim();
    page.value = 1;
  }, 300);
});
watch(hideFull, () => (page.value = 1));
onBeforeUnmount(() => clearTimeout(timer));

const path = computed(() => {
  const params = new URLSearchParams({ page: String(page.value) });
  if (search.value) params.set('q', search.value);
  if (hideFull.value) params.set('hideFull', 'true');
  if (session.user) params.set('signedIn', 'true');
  return `/api/public/leagues?${params}`;
});
const { data, loading, error, refresh } = usePublicContent<PublicLeagues>(() => path.value, () => session.load());

const dialog = useTemplateRef<InstanceType<typeof JoinLeagueDialog>>('dialog');
const toast = useTemplateRef<InstanceType<typeof LeagueToast>>('toast');
/** Back to the team the player came from; undefined while its name loads (the heading keeps the space). */
const back = computed(() => {
  if (preferred.value === null || (ready.value && !team.value)) return null;
  return team.value ? { to: `/team/${team.value.id}`, text: team.value.name } : undefined;
});
const createPath = computed(() => (team.value ? `/leagues/new?team=${team.value.id}` : '/leagues/new'));

function join(league: PublicLeagueItem) {
  if (session.user) dialog.value?.open(league);
  else void navigateTo({ path: '/login', query: { next: route.fullPath } });
}
function onJoined(name: string) {
  toast.value?.show('You joined the league', name);
  void refresh();
}
</script>

<template>
  <div class="mx-auto max-w-[1100px] px-4 md:px-6 py-8">
    <LeagueHead title="Public leagues" :back="back">
      Open to every team.
      <template #actions><NuxtLink :to="createPath" class="btn btn-ghost rounded-lg whitespace-nowrap max-sm:!px-3">Create league</NuxtLink></template>
    </LeagueHead>

    <div class="flex flex-wrap items-center gap-x-5 gap-y-3 mb-4">
      <label class="flex items-center gap-2 min-h-11 cursor-pointer"><input v-model="hideFull" type="checkbox" class="switch" />Hide full leagues</label>
      <div class="ml-auto w-full sm:w-72">
        <label class="sr-only" for="lg-q">Search leagues</label>
        <input id="lg-q" v-model="query" type="search" class="field rounded-lg" placeholder="Search leagues" maxlength="30" autocomplete="off" />
      </div>
    </div>

    <p v-if="error" class="bg-(--panel) rounded-[10px] px-4 py-6" role="alert">{{ error }}</p>
    <p v-else-if="!data && loading" class="bg-(--panel) rounded-[10px] px-4 py-6 text-(--muted)" role="status">Loading the leagues…</p>
    <template v-else-if="data">
      <section aria-label="Public leagues">
        <table class="row-table row-hover w-full text-sm table-fixed sm:table-auto">
          <caption class="sr-only">Public leagues</caption>
          <thead>
            <tr class="text-left text-(--muted) text-xs uppercase tracking-wider">
              <th scope="col" class="pl-3 sm:pl-4 pr-2 py-2">League</th>
              <th scope="col" class="px-2 py-2 text-right w-32 max-sm:hidden">Teams</th>
              <th scope="col" class="px-3 py-2 w-28 sm:w-32"><span class="sr-only">Join or open</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="!data.items.length">
              <td colspan="3" class="px-4 py-8 text-(--muted)">
                <p role="status">{{ search || hideFull ? 'No league matches. Try another name, or create your own league.' : 'No public leagues yet. Create the first one.' }}</p>
              </td>
            </tr>
            <tr v-for="l in data.items" :key="l.id">
              <td class="pl-3 sm:pl-4 pr-2 py-1 min-w-0">
                <NuxtLink :to="`/leagues/${l.id}`" class="flex items-center gap-2 sm:gap-3 min-w-0 min-h-11 group">
                  <span class="w-9 h-9 shrink-0 grid place-items-center bg-(--panel-2) max-sm:hidden" aria-hidden="true"><LeagueIcon name="globe" /></span>
                  <span class="min-w-0 flex-1">
                    <span class="block display font-bold text-lg leading-tight break-words group-hover:text-(--orange)">{{ l.name }}</span>
                    <span class="block text-xs text-(--muted)">Classic · {{ sinceText(l) }}</span>
                    <span class="block text-xs tabular-nums sm:hidden">{{ l.maxTeams === null ? teamsText(l.teams) : `${formatRank(l.teams)} of ${teamsText(l.maxTeams)}` }}</span>
                  </span>
                </NuxtLink>
              </td>
              <td class="px-2 py-1 text-right tabular-nums max-sm:hidden">
                <span class="num text-xl sm:text-2xl leading-tight">{{ formatRank(l.teams) }}</span>
                <span v-if="l.maxTeams !== null" class="block text-xs text-(--muted)">of {{ formatRank(l.maxTeams) }}</span>
              </td>
              <td class="px-3 py-1 text-center">
                <NuxtLink v-if="l.mine" :to="`/leagues/${l.id}`" class="btn btn-ghost rounded-lg w-20" :aria-label="`Open ${l.name}`">Open</NuxtLink>
                <span v-else-if="isFull(l)" class="font-semibold text-(--muted)">Full</span>
                <button v-else type="button" class="btn btn-orange tag w-20" :aria-label="`Join ${l.name}`" @click="join(l)">Join</button>
              </td>
            </tr>
          </tbody>
        </table>
      </section>
      <LeaguePager v-model="page" class="mt-4" :info="data" things="leagues" />
    </template>
    <JoinLeagueDialog ref="dialog" :preferred="preferred" @joined="onJoined" />
    <LeagueToast ref="toast" />
  </div>
</template>
