<script setup lang="ts">
// Home: the countdown to the next lock (or "Games on"), Classic fantasy, Leaders, the Round's games and news.
// The frame and headings render on the server; the data loads in the browser.
import { computed, ref, watch } from 'vue';
import type { PlayerCard, TeamPlayerView } from '@shared/userteams';
import CreateTeamLink from '~/components/CreateTeamLink.vue';
import NewsCardLink from '~/components/NewsCardLink.vue';
import GameChip from '~/components/home/GameChip.vue';
import HeroScene from '~/components/home/HeroScene.vue';
import LeadersTable from '~/components/home/LeadersTable.vue';
import ClubJersey from '~/components/team/ClubJersey.vue';
import PlayerCardDialog from '~/components/team/PlayerCardDialog.vue';
import { apiRequest } from '~/composables/useApi';
import { useCountdown } from '~/composables/useCountdown';
import { useGameMoved, useGameState } from '~/composables/useGameState';
import { usePublicContent } from '~/composables/usePublicContent';
import { useSessionStore } from '~/stores/session';
import { useUserteamsStore } from '~/stores/userteams';
import type { HomeData, Leader, LeaderLists } from '~/types/api';
import { countdownUnits, formatDay, formatTime, isHttpUrl, isReadOnlyStatus } from '~/utils/game';
import { teamPath } from '~/utils/team';

definePageMeta({ layout: 'app' });
useHead({ title: 'EuroLeague fantasy basketball' });

const session = useSessionStore();
const userteams = useUserteamsStore();
// The Classic card lists the player's teams (the layout loads them too; the store asks once).
watch(
  () => session.user?.id,
  (id) => (id ? void userteams.load() : undefined),
  { immediate: true },
);
const { state, loaded, refresh } = useGameState();
const { data: home, loading: homeLoading, error: homeError, reload: reloadHome, refresh: refreshHome } = usePublicContent<HomeData>(() => '/api/public/home');
// The Round's games and the Leaders change when the game moves on (the layout reloads the player's teams).
useGameMoved(() => void reloadHome());
// While games are on or being checked, the numbers so far: read again with the game state, every minute.
watch(state, (next, previous) => {
  if (previous && next && !next.simulation && isReadOnlyStatus(next.status)) void refreshHome();
});
const leadersOf = ref<'night' | 'round'>('round');
const LEADER_LISTS: { key: keyof LeaderLists; title: string }[] = [
  { key: 'score', title: 'Fantasy score' },
  { key: 'points', title: 'Points' },
  { key: 'rebounds', title: 'Rebounds' },
  { key: 'assists', title: 'Assists' },
];
/** The player pop-up. A leader has only his name and club here: the card's own data says the rest. */
const cardPlayer = ref<TeamPlayerView | null>(null);
const cardError = ref('');
let wanted = '';
async function openLeader(leader: Leader) {
  wanted = leader.playerCode;
  cardError.value = '';
  try {
    const { player } = await apiRequest<PlayerCard>(`/api/public/players/${encodeURIComponent(leader.playerCode)}/card`);
    if (wanted === leader.playerCode) cardPlayer.value = player;
  } catch (err) {
    if (wanted === leader.playerCode) cardError.value = err instanceof Error ? err.message : 'The player card could not be loaded.';
  }
}

const locked = computed(() => isReadOnlyStatus(state.value?.status));
const checking = computed(() => state.value?.status === 'CHECK_LIVE_SCORES');
const current = computed(() => (state.value?.round && state.value.turn ? { round: state.value.round, turn: state.value.turn } : null));
const confirmed = computed(() => !!current.value?.turn.confirmed && !!current.value.turn.lockAt);
const { parts } = useCountdown(() => (current.value && !locked.value && confirmed.value ? current.value.turn.lockAt : null), refresh);
const lockAtText = computed(() => {
  const at = current.value?.turn.lockAt;
  return at ? `${formatDay(at, { weekday: 'long', day: 'numeric', month: 'long' })} at ${formatTime(at)}` : '';
});
const firstGame = computed(() => state.value?.firstGame ?? null);
const NUMERIC_DAY: Intl.DateTimeFormatOptions = { day: '2-digit', month: '2-digit', year: 'numeric' };
</script>

<template>
  <section class="court border-b border-(--line)" aria-labelledby="hero-title">
    <HeroScene boxes="classic-h" />
    <div class="relative mx-auto max-w-[1360px] px-4 md:px-6 py-10 md:py-14 grid gap-10 xl:grid-cols-[1fr_1.35fr] items-end">
      <!-- At the bottom of the hero, so that the map stays free above the text. -->
      <div class="min-w-0 min-h-[15rem] flex flex-col justify-end xl:-mb-9">
        <div class="hero-text">
          <template v-if="current && checking">
            <h1 id="hero-title" class="sr-only">Round {{ current.round.number }}, Turn {{ current.turn.number }} of {{ current.round.turnCount }}</h1>
            <p class="hero-title display font-extrabold uppercase whitespace-nowrap">Final scores <span class="text-[#f2b53c]">being checked</span></p>
          </template>
          <template v-else-if="current && locked">
            <h1 id="hero-title" class="sr-only">Round {{ current.round.number }}, Turn {{ current.turn.number }} of {{ current.round.turnCount }}</h1>
            <p class="hero-title display font-extrabold uppercase whitespace-nowrap">
              <span class="live text-[0.7em] align-middle mr-3"><span class="live-dot signal !w-3 !h-3" aria-hidden="true"></span>Live</span>Games on
            </p>
          </template>
          <template v-else-if="current">
            <h1 id="hero-title" class="sr-only">Round {{ current.round.number }}, Turn {{ current.turn.number }} of {{ current.round.turnCount }} locks in</h1>
            <template v-if="confirmed && parts">
              <p class="hero-title num whitespace-nowrap tick" aria-hidden="true">
                <template v-for="(u, i) in countdownUnits(parts)" :key="u.letter">{{ i ? ' ' : '' }}{{ u.value }}<span class="text-(--orange)">{{ u.letter }}</span></template>
              </p>
              <p class="sr-only">Turn {{ current.turn.number }} locks on {{ lockAtText }}, at the first tip-off.</p>
            </template>
            <p v-else class="hero-title num">TBC<span class="sr-only">: the lock time is not confirmed yet.</span></p>
            <p v-if="firstGame" class="mt-3 text-lg">
              First tip-off: <strong>{{ firstGame.home.name }}</strong> vs <strong>{{ firstGame.away.name }}</strong><template v-if="confirmed && firstGame.tipOffAt">, {{ formatDay(firstGame.tipOffAt, NUMERIC_DAY) }}, {{ formatTime(firstGame.tipOffAt) }}</template><template v-else>, time to be confirmed</template>
            </p>
          </template>
          <template v-else-if="loaded">
            <h1 id="hero-title" class="hero-title display font-extrabold uppercase">Your team.<br />Every game <span class="text-(--orange)">counts.</span></h1>
            <p class="mt-5 text-lg max-w-[48ch]">Pick five EuroLeague players, a 6th man, a bench and a coach. Every point they score in a real game counts for your team.</p>
          </template>
          <h1 v-else id="hero-title" class="sr-only">EuroLeague fantasy basketball</h1>
          <div v-if="session.checked && !session.user" class="mt-6">
            <NuxtLink to="/rules" class="btn btn-orange tag">How to play</NuxtLink>
          </div>
        </div>
      </div>

      <!-- Two columns: the player's teams, and the draft leagues to come. -->
      <div class="grid gap-x-6 gap-y-8 sm:grid-cols-2 min-w-0">
        <section aria-labelledby="classic-h" class="grid gap-3 content-start min-w-0">
          <div class="flex items-center justify-between gap-3 min-h-8">
            <h2 id="classic-h" class="display font-bold text-base uppercase tracking-wide">Classic fantasy</h2>
            <NuxtLink to="/rules" class="w-8 h-8 shrink-0 grid place-items-center text-(--muted) hover:text-(--orange)" aria-label="Classic fantasy rules">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="M9.2 9.2a2.9 2.9 0 0 1 5.6 1c0 1.9-2.8 2.4-2.8 4M12 17.3v.1" /></svg>
            </NuxtLink>
          </div>
          <div class="min-h-[9.25rem] grid">
            <div v-if="session.checked && session.user" class="grid gap-3 content-start">
              <NuxtLink
                v-for="t in userteams.teams"
                :key="t.id"
                :to="teamPath(t)"
                class="bg-(--panel) rounded-md team-box min-h-17 overflow-hidden flex items-stretch"
              >
                <!-- The jersey of the team's favourite club. -->
                <span class="w-16 shrink-0 grid place-items-center bg-black/30">
                  <ClubJersey :team-code="t.favouriteTeamCode ?? ''" :tag="t.favouriteTeamTag ?? ''" size="md" />
                </span>
                <span class="min-w-0 flex-1 self-center px-4 py-2">
                  <span class="block display font-bold text-xl truncate">{{ t.name }}</span>
                  <span v-if="!t.saved" class="block text-sm text-(--muted)">Pick your players</span>
                </span>
              </NuxtLink>
              <CreateTeamLink v-if="userteams.list ? userteams.canCreate : userteams.error" class="rounded-md bg-(--text) hover:bg-white text-(--ink) px-5 py-2.5 flex flex-col gap-1">
                <span class="display font-bold text-2xl uppercase">+ Create team</span>
                <span v-if="userteams.list" class="text-sm text-(--muted-on-light)">{{ userteams.teams.length }} of {{ userteams.maxTeams }} teams used.</span>
              </CreateTeamLink>
            </div>
            <div v-else-if="session.checked" class="rounded-md bg-(--panel) px-5 py-5">
              <p class="display font-bold text-2xl uppercase">Play Classic fantasy</p>
              <p class="text-sm text-(--muted) mt-1">Build up to 2 teams of EuroLeague players and compete in the Global League.</p>
              <div class="mt-4 flex flex-wrap gap-3">
                <NuxtLink to="/signup" class="btn btn-orange tag">Create account</NuxtLink>
                <NuxtLink to="/login" class="btn btn-ghost">Sign in</NuxtLink>
              </div>
            </div>
          </div>
        </section>
        <section aria-labelledby="draft-h" class="grid gap-3 content-start min-w-0">
          <h2 id="draft-h" class="display font-bold text-base uppercase tracking-wide min-h-8 flex items-center">Draft leagues</h2>
          <div class="rounded-md bg-(--panel) min-h-17 px-4 py-2 flex items-center gap-3 text-(--muted)">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" class="shrink-0" aria-hidden="true"><path d="M12 4v16M4 12h16" /></svg>
            <span>
              <span class="block display font-bold text-xl">Create/Join</span>
              <span class="block text-sm">Coming later</span>
            </span>
          </div>
        </section>
      </div>
    </div>
  </section>

  <div class="mx-auto max-w-[1360px] px-4 md:px-6 py-10 grid gap-10">
    <div class="grid gap-10 min-w-0 content-start">
      <p v-if="homeError" class="slab px-4 py-3" role="alert">{{ homeError }}</p>
      <section aria-labelledby="leaders" class="@container">
        <div class="flex flex-wrap items-center gap-x-3 gap-y-2 mb-4">
          <h2 id="leaders" class="display font-bold text-3xl uppercase">Leaders</h2>
          <div v-if="home" class="flex gap-1 ml-auto" role="group" aria-label="Leaders of">
            <button type="button" class="chip tag px-4" :aria-pressed="leadersOf === 'round'" @click="leadersOf = 'round'">{{ home.leaders.round ? `Round ${home.leaders.round.number}` : 'Last Round' }}</button>
            <button type="button" class="chip tag px-4" :aria-pressed="leadersOf === 'night'" @click="leadersOf = 'night'">Of the night</button>
          </div>
        </div>
        <div v-if="home" class="grid gap-4 @xl:grid-cols-2 @5xl:grid-cols-4">
          <LeadersTable v-for="l in LEADER_LISTS" :key="l.key" :title="l.title" :items="home.leaders[leadersOf]?.[l.key] ?? []" @open="openLeader" />
        </div>
        <p v-else-if="homeLoading" class="text-(--muted)">Loading…</p>
        <p v-if="cardError" class="mt-3" role="alert">{{ cardError }}</p>
        <PlayerCardDialog :player="cardPlayer" @close="cardPlayer = null" />
      </section>
    </div>

    <!-- Layout rule (Chris, 2026-12-31), on large screens: a Round with 3 or more Turns shows them one under the other, two games
         per row, and an odd last game fills its row. A Round with 2 Turns keeps two columns, one per Turn.
         Smaller screens: always Turn by Turn, one game per row. -->
    <section v-if="home?.round" aria-labelledby="round-games-h" class="min-w-0">
      <h2 id="round-games-h" class="display font-bold text-3xl uppercase mb-4">Round {{ home.round.number }} games</h2>
      <div class="grid gap-x-6" :class="{ 'xl:grid-cols-2': home.round.turns.length === 2 }">
        <div v-for="turn in home.round.turns" :key="turn.number" class="min-w-0">
          <h3 class="flex items-baseline gap-3 mb-2 mt-4">
            <span class="display font-bold text-base uppercase">Turn {{ turn.number }}</span>
            <span class="text-sm text-(--muted)">{{ formatDay(turn.gameDate, { weekday: 'long', day: 'numeric', month: 'long' }) }}</span>
          </h3>
          <ul class="grid gap-2" :class="{ 'xl:grid-cols-2 xl:[&>li:last-child:nth-child(odd)]:col-span-2': home.round.turns.length > 2 }">
            <GameChip v-for="game in turn.games" :key="game.gameCode" :game="game" />
          </ul>
        </div>
      </div>
    </section>

    <section aria-labelledby="news-h" class="min-w-0">
      <div class="flex items-baseline justify-between mb-4">
        <h2 id="news-h" class="display font-bold text-3xl uppercase">Latest news</h2>
        <NuxtLink to="/news" class="text-sm font-semibold underline underline-offset-4 hover:text-(--orange)">All news</NuxtLink>
      </div>
      <ul v-if="home?.news.length" class="grid gap-3 lg:grid-cols-3">
        <li v-for="item in home.news" :key="item.slug"><NewsCardLink :item="item" compact /></li>
      </ul>
      <p v-else-if="home" class="text-(--muted)">No news yet.</p>
      <aside v-if="state?.sponsor" class="mt-6 border border-(--line) px-4 py-6 text-center" aria-label="Sponsor">
        <p class="text-xs text-(--muted)">Presented by</p>
        <a v-if="isHttpUrl(state.sponsor.url)" :href="state.sponsor.url" target="_blank" rel="noopener noreferrer sponsored" class="display font-bold text-2xl hover:text-(--orange)">
          {{ state.sponsor.text }}<span class="sr-only"> (opens in a new tab)</span>
        </a>
        <p v-else class="display font-bold text-2xl">{{ state.sponsor.text }}</p>
      </aside>
    </section>
  </div>
</template>
