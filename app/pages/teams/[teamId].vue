<script setup lang="ts">
// Another player's team, read-only, always as it was at the latest lock (changes made since stay hidden until the next
// Turn locks), with each player's points in that Turn. Opened from the rankings; signed-in players only.
import { computed, onMounted, ref, shallowRef } from 'vue';
import type { Position, Role, Slot } from '@shared/team-rules';
import type { Market, MarketFixture, ScoredSlot, TeamPlayerView, TeamView } from '@shared/userteams';
import CourtLines from '~/components/CourtLines.vue';
import FormAlert from '~/components/FormAlert.vue';
import TeamCrest from '~/components/home/TeamCrest.vue';
import PlayerCardDialog from '~/components/team/PlayerCardDialog.vue';
import PlayerToken from '~/components/team/PlayerToken.vue';
import { apiRequest } from '~/composables/useApi';
import { useGameState } from '~/composables/useGameState';
import { formatRank, formatScore, STATUS_LABEL, STATUS_TONE } from '~/utils/game';
import { courtSpotsOf } from '~/utils/team';

definePageMeta({ layout: 'app', middleware: 'signed-in', key: (route) => route.fullPath });

const route = useRoute();
const teamId = Number(route.params.teamId);
const view = shallowRef<TeamView | null>(null);
const fixtures = shallowRef<Record<string, MarketFixture[]>>({});
const error = ref('');
const cardPlayer = ref<TeamPlayerView | null>(null);
const { state: game } = useGameState();

useHead({ title: () => view.value?.team.name ?? 'Team' });

onMounted(async () => {
  if (!Number.isInteger(teamId) || teamId < 1) {
    error.value = 'This team does not exist.';
    return;
  }
  try {
    view.value = await apiRequest<TeamView>(`/api/userteam-views/${teamId}`);
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'This team could not be loaded.';
    return;
  }
  // The Turn and opponent under each player (the market's fixtures; the page works without them).
  apiRequest<Market>('/api/public/market')
    .then((m) => (fixtures.value = m.fixtures))
    .catch(() => undefined);
});

const asSlot = (s: ScoredSlot): Slot => ({ slot: s.slot, position: s.position as Position, role: s.role as Role, playerId: s.player?.id ?? null });
const ofRole = (role: Role) => view.value?.slots.filter((s) => s.role === role) ?? [];
/** His Round points so far (a Turn 1 player keeps his during Turn 2). */
const scoreOf = (s: ScoredSlot) => ({ points: s.roundPoints, dnp: s.roundDnp });
const fixturesOf = (s: ScoredSlot) => (s.player ? fixtures.value[s.player.teamCode] : undefined);

const courtSpots = computed(() => courtSpotsOf(ofRole('STARTER')));

const cards = computed(() => {
  const v = view.value;
  if (!v) return [];
  const turnLabel = v.turn ? `Turn ${v.turn.number}${v.turn.live ? ' live' : ''}` : 'Turn';
  return [
    { label: 'Global rank', value: v.team.globalRank === null ? '–' : formatRank(v.team.globalRank) },
    { label: 'Season total', value: formatScore(v.team.seasonScore) },
    { label: turnLabel, value: v.turnScore === null ? '–' : formatScore(v.turnScore) },
    {
      label: v.turn ? `${v.turn.roundName}${v.final ? '' : ' so far'}` : 'Round',
      value: v.roundScore === null ? '–' : formatScore(v.roundScore),
    },
  ];
});
</script>

<template>
  <div class="mx-auto max-w-[872px] px-4 md:px-6 py-6">
    <NuxtLink to="/rankings" class="inline-flex items-center gap-1 text-sm text-(--muted) hover:text-(--text) min-h-11">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>Global League
    </NuxtLink>
    <FormAlert v-if="error" :message="error" />
    <p v-else-if="!view" class="text-(--muted)" role="status">Loading the team…</p>
    <template v-else>
      <div class="flex flex-wrap items-center gap-4 mb-4">
        <TeamCrest :code="view.team.favouriteTeamTag ?? ''" :url="view.team.crestUrl" />
        <div class="min-w-0 mr-auto">
          <h1 class="display font-bold text-4xl leading-none truncate">{{ view.team.name }}</h1>
          <p class="text-(--muted) mt-1">{{ view.team.ownerName }}</p>
        </div>
        <span v-if="game?.status" class="inline-block rounded-lg px-2.5 py-1 text-sm leading-tight text-center display font-bold uppercase tracking-wide" :class="[STATUS_TONE[game.status], { 'status-hop': game.status === 'SUBS_OPEN' }]">{{ STATUS_LABEL[game.status] }}</span>
      </div>
      <dl class="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
        <div v-for="c in cards" :key="c.label" class="slab px-3 py-2 min-w-0 flex flex-col items-center justify-center text-center">
          <dt class="text-[11px] font-bold uppercase tracking-wide text-(--muted)">{{ c.label }}</dt>
          <dd class="num text-3xl leading-tight">{{ c.value }}</dd>
        </div>
      </dl>
      <p v-if="!view.turn" class="text-(--muted)">This team has no locked lineup yet. It shows here once the next Turn locks.</p>

      <!-- The own team page's court and reserves (pages/team/[teamId]/roster.vue): keep the two alike. -->
      <section v-if="view.slots.length" aria-labelledby="tv-court" class="min-w-0">
        <h2 id="tv-court" class="sr-only">Starting five</h2>
        <div class="court court-warm border border-(--line) h-[440px] sm:h-[520px]">
          <CourtLines />
          <div v-for="{ slot, spot } in courtSpots" :key="slot.slot" class="absolute -translate-x-1/2 -translate-y-1/2" :class="spot">
            <PlayerToken
              :place="asSlot(slot)"
              :player="slot.player ?? undefined"
              :captain="slot.player !== null && slot.player.id === view.captainPlayerId"
              :played="false"
              :picked="false"
              :target="false"
              :can-trade="false"
              :fixtures="fixturesOf(slot)"
              :score="scoreOf(slot)"
              compact
              @open="cardPlayer = $event"
            />
          </div>
        </div>
        <div class="mt-4 grid justify-center gap-x-10 lg:gap-x-16 xl:gap-x-9 2xl:gap-x-20 gap-y-8 sm:grid-cols-[auto_auto]">
          <div>
            <h3 class="display font-bold text-lg leading-tight mb-5 uppercase text-center">6th <span class="sr-only">man &amp; coach</span> <span class="text-sm font-semibold text-(--muted)">(100% FPT)</span></h3>
            <ul class="reserve-grid grid-cols-2 sm:grid-cols-1">
              <li v-for="s in ofRole('SIXTH')" :key="s.slot" class="pale-slot">
                <span class="sr-only">6th man</span>
                <PlayerToken
                  :place="asSlot(s)"
                  :player="s.player ?? undefined"
                  :captain="false"
                  :played="false"
                  :picked="false"
                  :target="false"
                  :can-trade="false"
                  :fixtures="fixturesOf(s)"
                  :score="scoreOf(s)"
                  compact
                  @open="cardPlayer = $event"
                />
              </li>
              <li v-for="s in ofRole('COACH')" :key="s.slot" class="pale-slot pale-slot-dim">
                <span class="sr-only">Head coach</span>
                <PlayerToken
                  :place="asSlot(s)"
                  :player="s.player ?? undefined"
                  :captain="false"
                  :played="false"
                  :picked="false"
                  :target="false"
                  :can-trade="false"
                  :fixtures="fixturesOf(s)"
                  :score="scoreOf(s)"
                  compact
                  @open="cardPlayer = $event"
                />
              </li>
            </ul>
          </div>
          <div>
            <h3 class="display font-bold text-lg leading-tight mb-5 uppercase text-center">Bench <span class="text-sm font-semibold text-(--muted)">(50% FPT)</span></h3>
            <ul class="reserve-grid grid-cols-2 pale-slot">
              <li v-for="s in ofRole('BENCH')" :key="s.slot">
                <span class="sr-only">Bench</span>
                <PlayerToken
                  :place="asSlot(s)"
                  :player="s.player ?? undefined"
                  :captain="false"
                  :played="false"
                  :picked="false"
                  :target="false"
                  :can-trade="false"
                  :fixtures="fixturesOf(s)"
                  :score="scoreOf(s)"
                  compact
                  @open="cardPlayer = $event"
                />
              </li>
            </ul>
          </div>
        </div>
      </section>
      <PlayerCardDialog :player="cardPlayer" @close="cardPlayer = null" />
    </template>
  </div>
</template>
