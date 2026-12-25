<!-- The sidebar and More-drawer navigation: the main pages and the Draft placeholder. The player's teams and Create team are on Home. -->
<script setup lang="ts">
import NavIcon from './NavIcon.vue';
import { isCurrent, MAIN_NAV } from '~/utils/nav';

defineProps<{ current: string }>();
const linkClass = (active: boolean) =>
  `nav-link flex items-center gap-3 px-4 min-h-11 font-semibold ${active ? '' : 'text-(--muted) hover:text-(--text) hover:bg-(--panel)'}`;
</script>

<template>
  <ul class="grid gap-0.5">
    <li v-for="item in MAIN_NAV" :key="item.to">
      <NuxtLink :to="item.to" :class="linkClass(isCurrent(current, item.to))" :aria-current="isCurrent(current, item.to) ? 'page' : undefined">
        <NavIcon :name="item.icon" :size="20" />{{ item.label }}
      </NuxtLink>
    </li>
  </ul>
  <p class="px-4 mt-6 mb-1 text-xs font-bold uppercase tracking-wider text-(--muted)">Draft leagues</p>
  <p class="px-4 text-sm text-(--muted)">Coming later.</p>
</template>
