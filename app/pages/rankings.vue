<script setup lang="ts">
// Rankings: the Global League (season) and each Round (provisional after each completed Turn, final once the Round is
// completed). Public; 50 teams a page (teams without a rank yet come last), search by team or manager name; your own teams are marked.
// Ranks change only when a Turn is completed, never during the games. ?country=GR or ?club=PAN (from the team overview)
// shows one league: the same lists, with the ranks inside it.
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import type { Rankings } from '@shared/userteams';
import TeamCrest from '~/components/home/TeamCrest.vue';
import { useGameMoved, useGameState } from '~/composables/useGameState';
import { usePublicContent } from '~/composables/usePublicContent';
import { useSessionStore } from '~/stores/session';
import { useUserteamsStore } from '~/stores/userteams';
import { formatRank, formatScore } from '~/utils/game';

definePageMeta({ layout: 'app' });

const route = useRoute();
/** The league in the address; anything that isn't a code is ignored (the Global League). */
const league = computed(() => {
  for (const kind of ['country', 'club'] as const) {
    const code = route.query[kind];
    if (typeof code === 'string' && /^[A-Z0-9]{2,5}$/.test(code)) return { kind, code };
  }
  return null;
});

type Scope = 'season' | 'round';
const scope = ref<Scope>('season');
const round = ref<number | null>(null);
const page = ref(1);
const query = ref('');
/** The search sent to the API, 300 ms after the last key press. */
const search = ref('');
let searchTimer: ReturnType<typeof setTimeout> | undefined;
watch(query, (q) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    search.value = q.trim();
    page.value = 1;
  }, 300);
});
onBeforeUnmount(() => clearTimeout(searchTimer));

const path = computed(() => {
  const params = new URLSearchParams({ scope: scope.value, page: String(page.value) });
  if (scope.value === 'round' && round.value) params.set('round', String(round.value));
  if (search.value) params.set('q', search.value);
  if (league.value) params.set(league.value.kind, league.value.code);
  return `/api/public/rankings?${params}`;
});
const { data, loading, error, notFound, reload } = usePublicContent<Rankings>(() => path.value);
// Another league is another ranking: from its first page, without the search or the Round picked before.
watch(
  () => (league.value ? `${league.value.kind}:${league.value.code}` : ''),
  () => {
    query.value = search.value = '';
    round.value = null;
    page.value = 1;
  },
);
const leagueName = computed(() => {
  if (!league.value) return 'Global League';
  if (data.value?.league?.kind === league.value.kind && data.value.league.code === league.value.code) return data.value.league.name;
  return league.value.kind === 'country' ? 'Country league' : 'Club league';
});
useHead({ title: () => (league.value ? `${leagueName.value} rankings` : 'Rankings') });
// Ranks change when a Turn is completed: read them again (the layout reloads the player's own teams).
useGameMoved(() => void reload());

const { state: game } = useGameState();
const session = useSessionStore();
const userteams = useUserteamsStore();
watch(
  () => session.user?.id,
  (id) => (id ? void userteams.load() : undefined),
  { immediate: true },
);

const readOnlyNote = computed(() => {
  if (game.value?.status === 'GAME_LOCKED') return `Games are on. Ranks update when Turn ${game.value.turn?.number ?? ''} is completed.`;
  if (game.value?.status === 'CHECK_LIVE_SCORES') return 'Final scores are being checked. Ranks update when the Turn is completed.';
  return '';
});

const roundLabel = computed(() => {
  const r = data.value?.round;
  if (!r) return '';
  return `${r.name} · ${r.provisional ? 'provisional' : 'final'}`;
});
const subtitle = computed(() => {
  const d = data.value;
  if (!d) return '';
  const teams = `${formatRank(d.total)} ${d.total === 1 ? 'team' : 'teams'}`;
  const kind = league.value && (league.value.kind === 'country' ? 'Country league' : 'Club league');
  if (d.scope === 'season') return [kind, 'Season ranking', teams].filter(Boolean).join(' · ');
  return [kind, roundLabel.value || 'No Round ranked yet', teams].filter(Boolean).join(' · ');
});
const pageText = computed(() => {
  const d = data.value;
  if (!d || !d.total) return '';
  const from = (d.page - 1) * d.pageSize + 1;
  return `${formatRank(from)}–${formatRank(Math.min(d.total, d.page * d.pageSize))} of ${formatRank(d.total)}`;
});

/** Your teams, marked in the table. */
const ownIds = computed(() => new Set(session.user ? userteams.teams.map((t) => t.id) : []));

function setScope(next: Scope) {
  if (scope.value === next) return;
  scope.value = next;
  page.value = 1;
}
async function onTabKey(e: KeyboardEvent) {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  setScope(scope.value === 'season' ? 'round' : 'season');
  await nextTick();
  document.getElementById(`tab-${scope.value}`)?.focus();
}
function pickRound(e: Event) {
  round.value = Number((e.target as HTMLSelectElement).value) || null;
  page.value = 1;
}
/** At the ends the page buttons do nothing but stay focusable (aria-disabled), or the keyboard focus would be lost. */
function goTo(n: number) {
  if (data.value && n >= 1 && n <= data.value.pages) page.value = n;
}
const PAGER_BTN = 'btn btn-ghost rounded-lg !min-h-11 !px-3 sm:!px-4 aria-disabled:opacity-40 aria-disabled:cursor-not-allowed';
const medal = (rank: number) => (rank <= 3 ? `medal-${rank}` : '');
</script>

<template>
  <div class="mx-auto max-w-[1100px] px-4 md:px-6 py-8">
    <div class="flex flex-wrap items-end justify-between gap-3 mb-5">
      <div>
        <NuxtLink v-if="league" to="/rankings" class="inline-flex items-center gap-1 text-sm uppercase text-(--muted) hover:text-(--text) min-h-11">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>Global League
        </NuxtLink>
        <h1 class="display font-bold text-4xl md:text-5xl leading-none">{{ leagueName }}</h1>
        <p class="text-(--muted) mt-2 min-h-6">{{ subtitle }}</p>
      </div>
      <p v-if="readOnlyNote" class="text-sm bg-(--panel-2) px-3 py-2 border-l-4" :class="game?.status === 'GAME_LOCKED' ? 'border-[#ff5c5c]' : 'border-[#f2b53c]'">
        {{ readOnlyNote }}
      </p>
    </div>

    <div class="flex flex-wrap items-center gap-3 mb-4">
      <div role="tablist" aria-label="Ranking" class="flex gap-1" @keydown="onTabKey">
        <button
          v-for="t in (['season', 'round'] as const)"
          :id="`tab-${t}`"
          :key="t"
          type="button"
          role="tab"
          aria-controls="rk-panel"
          :aria-selected="scope === t"
          :tabindex="scope === t ? 0 : -1"
          class="chip tag px-5 !min-h-11 display text-lg"
          @click="setScope(t)"
        >
          {{ t === 'season' ? 'Season' : 'Round' }}
        </button>
      </div>
      <div v-if="scope === 'round' && data?.rounds.length">
        <label class="sr-only" for="rk-round">Round</label>
        <select id="rk-round" class="field rounded-lg !w-auto !min-h-11 display font-bold" :value="data.round?.number ?? ''" @change="pickRound">
          <option v-for="r in data.rounds" :key="r.number" :value="r.number">
            {{ r.name }}{{ r.number === data.round?.number && data.round.provisional ? ' (provisional)' : '' }}
          </option>
        </select>
      </div>
      <div class="ml-auto w-full sm:w-72">
        <label class="sr-only" for="rk-q">Search teams or managers</label>
        <input id="rk-q" v-model="query" type="search" class="field rounded-lg" placeholder="Search teams or managers" maxlength="24" autocomplete="off" />
      </div>
    </div>

    <div id="rk-panel" role="tabpanel" :aria-labelledby="`tab-${scope}`" class="grid gap-3">
      <section aria-label="Ranking">
        <p v-if="notFound" class="slab px-4 py-6" role="alert">This league does not exist.</p>
        <p v-else-if="error" class="slab px-4 py-6" role="alert">{{ error }}</p>
        <p v-else-if="loading && !data" class="slab px-4 py-6 text-(--muted)" role="status">Loading the ranking…</p>
        <table v-else-if="data" class="row-table row-hover w-full text-sm table-fixed sm:table-auto">
          <caption class="sr-only">
            {{ data.scope === 'season' ? `${leagueName}, season ranking` : `${leagueName}, ${roundLabel || 'Round'} ranking` }}
          </caption>
          <thead>
            <tr class="text-left text-(--muted) text-xs uppercase tracking-wider">
              <th scope="col" class="pl-3 sm:pl-4 pr-1 sm:pr-2 py-2 w-[4.6rem] sm:w-24">Rank</th>
              <th scope="col" class="px-2 py-2">Team</th>
              <th scope="col" class="pl-1 sm:pl-2 pr-3 sm:pr-4 py-2 text-right w-[5.4rem] sm:w-28">{{ data.scope === 'season' ? 'Total' : 'Points' }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="!data.items.length">
              <td colspan="3" class="px-4 py-8 text-(--muted)">
                {{ search ? 'No team matches this search. Try another name.' : 'No teams yet.' }}
              </td>
            </tr>
            <tr v-for="r in data.items" :key="r.teamId" :class="{ 'rank-me': ownIds.has(r.teamId) }">
              <td class="pl-3 sm:pl-4 pr-1 sm:pr-2 py-2">
                <span class="num text-xl sm:text-2xl" :class="(r.rank !== null && medal(r.rank)) || 'text-(--muted)'">
                  <template v-if="r.rank !== null">{{ formatRank(r.rank) }}</template>
                  <template v-else><span aria-hidden="true">–</span><span class="sr-only">Not ranked yet</span></template>
                </span>
              </td>
              <td class="px-2 py-1 min-w-0">
                <NuxtLink :to="`/teams/${r.teamId}`" class="flex items-center gap-2 sm:gap-3 min-w-0 group min-h-11">
                  <TeamCrest :code="r.favouriteTeamTag ?? ''" :url="r.crestUrl" />
                  <span class="min-w-0 flex-1">
                    <span class="block display font-bold text-lg leading-tight truncate group-hover:text-(--orange)">{{ r.name }}</span>
                    <span class="block text-xs text-(--muted) truncate">{{ r.ownerName }}</span>
                  </span>
                </NuxtLink>
              </td>
              <td class="pl-1 sm:pl-2 pr-3 sm:pr-4 py-2 text-right num text-xl sm:text-2xl">{{ r.score === null ? '–' : formatScore(r.score) }}</td>
            </tr>
          </tbody>
        </table>
      </section>
    </div>

    <div class="flex flex-wrap items-center justify-end gap-3 mt-4">
      <nav v-if="data && data.pages > 1" aria-label="Pages" class="flex items-center gap-1 sm:gap-2">
        <button type="button" :class="PAGER_BTN" :aria-disabled="data.page <= 1" aria-label="First 50 teams" @click="goTo(1)">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M18 6l-6 6 6 6M7 6v12" /></svg>
        </button>
        <button type="button" :class="PAGER_BTN" :aria-disabled="data.page <= 1" aria-label="Previous 50 teams" @click="goTo(page - 1)">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
        </button>
        <span class="text-sm tabular-nums min-w-28 sm:min-w-40 text-center" aria-live="polite">{{ pageText }}</span>
        <button type="button" :class="PAGER_BTN" :aria-disabled="data.page >= data.pages" aria-label="Next 50 teams" @click="goTo(page + 1)">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
        </button>
        <button type="button" :class="PAGER_BTN" :aria-disabled="data.page >= data.pages" aria-label="Last teams" @click="goTo(data.pages)">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M6 6l6 6-6 6M17 6v12" /></svg>
        </button>
      </nav>
    </div>
  </div>
</template>
