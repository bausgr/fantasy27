<!-- The ice blue box above a team's personal leagues (next to them on large screens): create, join with a code, find a public league. -->
<script setup lang="ts">
import LeagueIcon from './LeagueIcon.vue';

defineProps<{ teamId: number }>();
const emit = defineEmits<{ join: [] }>();
</script>

<template>
  <div class="join-box rounded-md p-4 pb-2">
    <div class="grid grid-cols-2 xl:grid-cols-1 gap-2">
      <NuxtLink :to="`/leagues/new?team=${teamId}`" class="btn join-main rounded-md">Create league</NuxtLink>
      <button type="button" class="btn join-second rounded-md !px-2" aria-haspopup="dialog" @click="emit('join')">Join with a code</button>
    </div>
    <NuxtLink :to="`/leagues?team=${teamId}`" class="mt-2 min-h-11 flex items-center justify-between gap-2 font-bold hover:underline">
      Find public leagues <LeagueIcon name="next" :size="18" />
    </NuxtLink>
  </div>
</template>
