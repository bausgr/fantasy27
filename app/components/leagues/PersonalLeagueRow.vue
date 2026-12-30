<!-- One private or public league on the team overview: the team's rank in it. Opens the league. -->
<script setup lang="ts">
import type { TeamLeague } from '@shared/leagues';
import { formatRank } from '~/utils/game';
import { sinceText, visibilityText } from '~/utils/leagues';
import LeagueIcon from './LeagueIcon.vue';

defineProps<{ league: TeamLeague }>();
</script>

<template>
  <NuxtLink :to="`/leagues/${league.id}`" class="team-box bg-(--panel) rounded-md flex items-center gap-3 px-4 py-2.5 min-h-16">
    <span class="w-9 h-9 shrink-0 grid place-items-center bg-(--panel-2) text-white" aria-hidden="true"><LeagueIcon :name="league.visibility === 'PRIVATE' ? 'lock' : 'globe'" /></span>
    <span class="min-w-0 flex-1">
      <span class="block display font-bold text-xl leading-tight break-words">{{ league.name }}</span>
      <span class="block text-xs text-(--muted)">{{ visibilityText(league.visibility) }} · {{ sinceText(league) }}</span>
    </span>
    <span class="text-right shrink-0">
      <span class="block num text-2xl leading-tight">
        <span class="sr-only">Your rank: </span>
        <template v-if="league.rank !== null">{{ formatRank(league.rank) }}</template>
        <template v-else><span aria-hidden="true">–</span><span class="sr-only">none yet</span></template>
      </span>
      <span class="block text-xs text-(--muted) tabular-nums">over {{ formatRank(league.teams) }}<span class="sr-only"> {{ league.teams === 1 ? 'team' : 'teams' }}</span></span>
    </span>
  </NuxtLink>
</template>
