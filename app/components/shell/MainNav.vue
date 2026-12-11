<!-- The sidebar and More-drawer navigation: the main pages, Classic fantasy and the Draft placeholder. -->
<script setup lang="ts">
import { useId } from 'vue';
import NavIcon from './NavIcon.vue';
import { isCurrent, MAIN_NAV } from '~/utils/nav';

defineProps<{ current: string; signedIn: boolean }>();
// The nav renders twice (sidebar and phone drawer), so the heading id must be unique per copy.
const classicId = useId();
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
  <p :id="classicId" class="px-4 mt-6 mb-1 text-xs font-bold uppercase tracking-wider text-(--muted)">Classic fantasy</p>
  <ul class="grid gap-0.5" :aria-labelledby="classicId">
    <li>
      <NuxtLink to="/create-team" :class="linkClass(isCurrent(current, '/create-team'))" :aria-current="isCurrent(current, '/create-team') ? 'page' : undefined">
        <NavIcon name="plus" :size="20" />Create team<!-- Placeholder until teams exist (Phase 5): every player has 0 of 2 teams for now. --><span v-if="signedIn" class="ml-auto text-xs font-normal">0 of 2</span>
      </NuxtLink>
    </li>
  </ul>
  <p class="px-4 mt-6 mb-1 text-xs font-bold uppercase tracking-wider text-(--muted)">Draft leagues</p>
  <p class="px-4 text-sm text-(--muted)">Coming later.</p>
</template>
