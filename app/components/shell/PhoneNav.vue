<!-- Phone bottom bar (below lg): Home, My team, Lineups, Stats and More (opens the drawer). -->
<script setup lang="ts">
import NavIcon from './NavIcon.vue';
import { isCurrent, PHONE_NAV } from '~/utils/nav';

defineProps<{ current: string; moreOpen: boolean }>();
const emit = defineEmits<{ more: [] }>();
</script>

<template>
  <nav aria-label="Main" class="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-(--panel) border-t border-(--line) grid grid-cols-5">
    <NuxtLink
      v-for="item in PHONE_NAV"
      :key="item.to"
      :to="item.to"
      class="flex flex-col items-center justify-center gap-0.5 h-16 text-xs font-semibold"
      :class="isCurrent(current, item.to) ? 'text-(--orange)' : 'text-(--muted)'"
      :aria-current="isCurrent(current, item.to) ? 'page' : undefined"
    >
      <NavIcon :name="item.icon" />{{ item.label }}
    </NuxtLink>
    <button
      type="button"
      class="flex flex-col items-center justify-center gap-0.5 h-16 text-xs font-semibold text-(--muted) cursor-pointer"
      aria-haspopup="dialog"
      :aria-expanded="moreOpen"
      aria-controls="more-menu"
      @click="emit('more')"
    >
      <NavIcon name="more" />More
    </button>
  </nav>
</template>
