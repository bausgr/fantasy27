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
const { team } = useLeagueTeams(() => preferred.value);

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
  <div class="mx-auto max-w-[1100px] px-4 md:px-6 py-6">
    <LeagueHead title="Public leagues" :back="team ? { to: `/team/${team.id}`, text: team.name } : null">
      Open to every team.
      <template #actions><NuxtLink :to="createPath" class="btn btn-ghost rounded-md whitespace-nowrap max-sm:!px-3">Create league</NuxtLink></template>
    </LeagueHead>

    <div class="flex flex-wrap items-center gap-x-5 gap-y-3 mb-4">
      <label class="flex items-center gap-2 min-h-11 cursor-pointer"><input v-model="hideFull" type="checkbox" class="switch" />Hide full leagues</label>
      <div class="ml-auto w-full sm:w-72">
        <label class="sr-only" for="lg-q">Search leagues</label>
        <input id="lg-q" v-model="query" type="search" class="field" placeholder="Search leagues" maxlength="30" autocomplete="off" />
      </div>
    </div>

    <p v-if="error" class="slab px-4 py-6" role="alert">{{ error }}</p>
    <p v-else-if="!data && loading" class="slab px-4 py-6 text-(--muted)" role="status">Loading the leagues…</p>
    <template v-else-if="data">
      <p v-if="!data.items.length" class="slab px-4 py-8 text-(--muted)" role="status">
        {{ search || hideFull ? 'No league matches. Try another name, or create your own league.' : 'No public leagues yet. Create the first one.' }}
      </p>
      <ul v-else class="slab divide-y divide-(--line)" aria-label="Public leagues">
        <li v-for="l in data.items" :key="l.id" class="px-3 sm:px-4 py-3 flex items-center gap-3">
          <span class="w-9 h-9 shrink-0 grid place-items-center bg-(--panel-2) max-sm:hidden" aria-hidden="true"><LeagueIcon name="globe" /></span>
          <div class="min-w-0 flex-1">
            <NuxtLink :to="`/leagues/${l.id}`" class="display font-bold text-lg leading-tight break-words hover:text-(--orange)">{{ l.name }}</NuxtLink>
            <p class="text-sm text-(--muted)">Classic · {{ sinceText(l) }}</p>
            <p class="text-sm tabular-nums sm:hidden">{{ l.maxTeams === null ? teamsText(l.teams) : `${formatRank(l.teams)} of ${teamsText(l.maxTeams)}` }}</p>
          </div>
          <p class="max-sm:hidden text-right tabular-nums">
            <span class="num text-xl">{{ formatRank(l.teams) }}</span>
            <span class="block text-xs text-(--muted)">{{ l.maxTeams === null ? (l.teams === 1 ? 'team' : 'teams') : `of ${teamsText(l.maxTeams)}` }}</span>
          </p>
          <div class="w-24 text-right shrink-0">
            <NuxtLink v-if="l.mine" :to="`/leagues/${l.id}`" class="btn btn-ghost rounded-md w-full" :aria-label="`Open ${l.name}`">Open</NuxtLink>
            <span v-else-if="isFull(l)" class="font-semibold text-(--muted)">Full</span>
            <button v-else type="button" class="btn btn-orange rounded-md w-full" :aria-label="`Join ${l.name}`" @click="join(l)">Join</button>
          </div>
        </li>
      </ul>
      <LeaguePager v-model="page" class="mt-4" :info="data" things="leagues" />
    </template>
    <JoinLeagueDialog ref="dialog" :preferred="preferred" @joined="onJoined" />
    <LeagueToast ref="toast" />
  </div>
</template>
