<script setup lang="ts">
// Team overview: the page between Home and the roster. The latest Round's rank and points, the game status, the team's
// leagues, and the pencil (rename, delete). Ranks change when a Turn is completed; points also while games are on.
import { computed, onMounted, ref, shallowRef, useTemplateRef } from 'vue';
import type { TeamOverview } from '@shared/userteams';
import CourtLines from '~/components/CourtLines.vue';
import FormAlert from '~/components/FormAlert.vue';
import EditTeamDialog from '~/components/team/EditTeamDialog.vue';
import LeagueRow from '~/components/team/LeagueRow.vue';
import TeamSummaryCard from '~/components/team/TeamSummaryCard.vue';
import { apiRequest } from '~/composables/useApi';
import { useGameMoved, useGameState } from '~/composables/useGameState';
import { useLiveReload } from '~/composables/useLiveReload';
import { isReadOnlyStatus } from '~/utils/game';

definePageMeta({ layout: 'app', middleware: 'signed-in', key: (route) => route.fullPath });

const route = useRoute();
const teamId = Number(route.params.teamId);

const overview = shallowRef<TeamOverview | null>(null);
const error = ref('');
/** Read out after a rename: the dialog closes and the name changes without a word otherwise. */
const announcement = ref('');
const editDialog = useTemplateRef<InstanceType<typeof EditTeamDialog>>('editDialog');
const { state: game, refresh } = useGameState();

useHead({ title: () => overview.value?.team.name ?? 'My team' });

async function load() {
  if (!Number.isInteger(teamId) || teamId < 1) {
    error.value = 'This team does not exist.';
    return;
  }
  try {
    overview.value = await apiRequest<TeamOverview>(`/api/userteams/${teamId}/overview`);
    error.value = '';
  } catch (err) {
    // A failed re-read keeps the numbers on the page.
    if (!overview.value) error.value = err instanceof Error ? err.message : 'The team could not be loaded.';
  }
}
onMounted(load);
useGameMoved(() => void load());
useLiveReload(load, () => overview.value !== null && (overview.value.round?.live === true || isReadOnlyStatus(game.value?.status)));

const hasCountry = computed(() => overview.value?.leagues.some((l) => l.kind === 'country') ?? false);
const leagues = computed(() => overview.value?.leagues ?? []);

function onRenamed(name: string) {
  if (overview.value) overview.value = { ...overview.value, team: { ...overview.value.team, name } };
  announcement.value = 'Team name saved.';
}
const onDeleted = () => navigateTo('/', { replace: true });
</script>

<template>
  <div>
    <p class="sr-only" role="status">{{ announcement }}</p>
    <div v-if="!overview" class="mx-auto max-w-[1100px] px-4 md:px-6 py-8">
      <h1 class="sr-only">Team overview</h1>
      <FormAlert v-if="error" :message="error" />
      <p v-else class="text-(--muted)" role="status">Loading your team…</p>
    </div>
    <template v-else>
      <section class="court court-warm relative overflow-hidden border-b border-(--line)" aria-labelledby="overview-title">
        <CourtLines />
        <div class="relative mx-auto max-w-[512px] px-4 py-8 md:py-12">
          <TeamSummaryCard :overview="overview" :game="game" @edit="editDialog?.open()" @expired="refresh" />
        </div>
      </section>

      <div class="mx-auto max-w-[1100px] px-4 md:px-6 py-8 grid gap-8 lg:grid-cols-2 items-start">
        <section aria-labelledby="main-leagues" class="min-w-0">
          <h2 id="main-leagues" class="display font-bold text-2xl uppercase tracking-wide mb-3">Main leagues</h2>
          <ul class="grid gap-2">
            <template v-for="league in leagues" :key="league.kind">
              <li><LeagueRow :league="league" :club-tag="overview.team.favouriteTeamTag" :crest-url="overview.team.crestUrl" /></li>
              <li v-if="league.kind === 'global' && !hasCountry">
                <NuxtLink to="/account" class="slab rounded-md border-dashed hover:border-(--orange) flex items-center gap-3 px-4 py-2.5 min-h-16">
                  <span class="w-9 h-9 shrink-0 grid place-items-center bg-(--panel-2) display font-bold" aria-hidden="true">+</span>
                  <span class="min-w-0">
                    <span class="block display font-bold text-xl leading-tight">Add your country</span>
                    <span class="block text-sm text-(--muted)">Set it in My account to see your country's league.</span>
                  </span>
                </NuxtLink>
              </li>
            </template>
          </ul>
          <div class="slab rounded-md px-4 py-4 mt-2">
            <h3 class="display font-bold text-xl text-(--muted)">Trophy Cup</h3>
            <p class="text-sm text-(--muted) mt-0.5">Groups, then knockout games against other teams: coming later.</p>
          </div>
        </section>
        <section aria-labelledby="personal-leagues" class="min-w-0">
          <h2 id="personal-leagues" class="display font-bold text-2xl uppercase tracking-wide mb-3">Personal leagues</h2>
          <div class="slab rounded-md px-4 py-4">
            <h3 class="display font-bold text-xl text-(--muted)">Play against your friends</h3>
            <p class="text-sm text-(--muted) mt-0.5">Create a league, join one with a code or join a public league: coming later.</p>
          </div>
        </section>
      </div>

      <EditTeamDialog
        ref="editDialog"
        :team-id="overview.team.id"
        :name="overview.team.name"
        :status="game?.status ?? null"
        :round-number="game?.round?.number ?? null"
        @renamed="onRenamed"
        @deleted="onDeleted"
      />
    </template>
  </div>
</template>
