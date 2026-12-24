<!-- One Main league on the team overview: the team's rank over the league's teams. Opens Rankings for that league. -->
<script setup lang="ts">
import { computed } from 'vue';
import type { OverviewLeague } from '@shared/userteams';
import TeamCrest from '~/components/home/TeamCrest.vue';
import { formatRank } from '~/utils/game';

const props = defineProps<{ league: OverviewLeague; clubTag: string | null; crestUrl: string | null }>();

const to = computed(() => (props.league.kind === 'global' ? '/rankings' : `/rankings?${props.league.kind}=${encodeURIComponent(props.league.code ?? '')}`));
</script>

<template>
  <NuxtLink :to="to" class="slab rounded-md hover:border-(--orange) flex items-center gap-3 px-4 py-2.5 min-h-16 group">
    <TeamCrest v-if="league.kind === 'club'" :code="clubTag ?? ''" :url="crestUrl" />
    <!-- The flag; the two letters where it can't load. -->
    <TeamCrest v-else-if="league.kind === 'country'" size="w-9 h-9 p-1.5" :code="league.code ?? ''" :url="league.code ? `/flags/${league.code.toLowerCase()}.svg` : null" />
    <span v-else class="w-9 h-9 shrink-0 grid place-items-center bg-(--panel-2) display font-bold" aria-hidden="true">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" /></svg>
    </span>
    <span class="display font-bold text-xl leading-tight min-w-0 flex-1 group-hover:text-(--orange)">{{ league.name }}</span>
    <span class="text-right shrink-0">
      <span class="block num text-2xl leading-tight">
        <span class="sr-only">Your rank: </span>
        <template v-if="league.rank !== null">{{ formatRank(league.rank) }}</template>
        <template v-else><span aria-hidden="true">–</span><span class="sr-only">none yet</span></template>
      </span>
      <span class="block text-xs text-(--muted) tabular-nums">over {{ formatRank(league.total) }}<span class="sr-only"> {{ league.total === 1 ? 'team' : 'teams' }}</span></span>
    </span>
  </NuxtLink>
</template>
