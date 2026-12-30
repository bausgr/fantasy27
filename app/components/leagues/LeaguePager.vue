<!-- First, previous, next, last: as on Rankings. -->
<script setup lang="ts">
import { computed } from 'vue';
import { formatRank } from '~/utils/game';
import LeagueIcon from './LeagueIcon.vue';

const props = defineProps<{ info: { total: number; page: number; pageSize: number; pages: number }; things: string }>();
const page = defineModel<number>({ required: true });
const text = computed(() => {
  const { total, page: p, pageSize } = props.info;
  return `${formatRank((p - 1) * pageSize + 1)}–${formatRank(Math.min(total, p * pageSize))} of ${formatRank(total)}`;
});
const BTN = 'btn btn-ghost !min-h-11 !px-3 sm:!px-4';
</script>

<template>
  <nav v-if="info.pages > 1" aria-label="Pages" class="flex items-center justify-end gap-1 sm:gap-2">
    <button type="button" :class="BTN" :disabled="info.page <= 1" :aria-label="`First ${things}`" @click="page = 1"><LeagueIcon name="first" :size="18" /></button>
    <button type="button" :class="BTN" :disabled="info.page <= 1" :aria-label="`Previous ${things}`" @click="page = info.page - 1"><LeagueIcon name="back" :size="18" /></button>
    <span class="text-sm tabular-nums min-w-28 text-center" aria-live="polite">{{ text }}</span>
    <button type="button" :class="BTN" :disabled="info.page >= info.pages" :aria-label="`Next ${things}`" @click="page = info.page + 1"><LeagueIcon name="next" :size="18" /></button>
    <button type="button" :class="BTN" :disabled="info.page >= info.pages" :aria-label="`Last ${things}`" @click="page = info.pages"><LeagueIcon name="last" :size="18" /></button>
  </nav>
</template>
