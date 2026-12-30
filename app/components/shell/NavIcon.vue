<!-- Line icons from the Courtside mockup. Decorative: the link or button carries the name. -->
<script setup lang="ts">
import type { NavIcon } from '~/utils/nav';

withDefaults(defineProps<{ name: NavIcon | 'close' | 'signOut'; size?: number }>(), { size: 22 });

const PATHS: Record<NavIcon | 'close' | 'signOut', string> = {
  home: 'M3 11l9-8 9 8v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z',
  stats: 'M5 20V11M11 20V5M17 20v-6M3 20h18',
  lineups: 'M4 4h7v16H4zM13 4h7v16h-7M7 8h1M7 12h1M16 8h1M16 12h1',
  injuries: 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z',
  news: 'M4 5h13v14H5a1 1 0 0 1-1-1zM17 9h3v9a1 1 0 0 1-2 0M7 9h7M7 13h7M7 16h4',
  schedule: 'M4 5h16v16H4zM4 10h16M9 3v4M15 3v4',
  standings: 'M4 20V10h4v10M10 20V4h4v16M16 20v-7h4v7',
  rules: 'M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h7',
  prizes: 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H5v1a3 3 0 0 0 3 3M16 6h3v1a3 3 0 0 1-3 3M12 13v4M8 21h8M9 17h6',
  contact: 'M4 6h16v12H4zM4 7l8 6 8-6',
  team: 'M7 3l-4 4 3 2v12h12V9l3-2-4-4h-3a2 2 0 0 1-4 0z',
  more: 'M4 7h16M4 12h16M4 17h16',
  plus: 'M12 5v14M5 12h14',
  rankings: 'M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3',
  leagues: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M2.5 20c.4-3.6 3-5.5 6.5-5.5s6.1 1.9 6.5 5.5M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14.8c2 .7 3.2 2.5 3.5 5.2',
  close: 'M6 6l12 12M18 6L6 18',
  signOut: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
};
</script>

<template>
  <svg :viewBox="'0 0 24 24'" :width="size" :height="size" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
    <path :d="PATHS[name]" />
  </svg>
</template>
