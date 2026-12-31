<!-- The sidebar and More-drawer navigation: the main pages in groups. The player's teams and Create team are on Home. -->
<script setup lang="ts">
import { useId } from 'vue';
import NavIcon from './NavIcon.vue';
import { isCurrent, MAIN_NAV } from '~/utils/nav';

defineProps<{ current: string }>();
/** The sidebar and the drawer can both be on the page: each needs its own ids. */
const uid = useId();
const linkClass = (active: boolean) =>
  `nav-link flex items-center gap-3 px-4 min-h-11 font-semibold ${active ? '' : 'text-(--muted) hover:text-(--text) hover:bg-(--panel)'}`;
</script>

<template>
  <div class="grid gap-4">
    <div v-for="(group, i) in MAIN_NAV" :key="i">
      <p v-if="group.title" :id="`${uid}-${i}`" class="px-4 mb-1 text-xs font-bold uppercase tracking-wider text-(--muted)">{{ group.title }}</p>
      <ul class="grid gap-0.5" :aria-labelledby="group.title ? `${uid}-${i}` : undefined">
        <li v-for="item in group.items" :key="item.to">
          <NuxtLink :to="item.to" :class="linkClass(isCurrent(current, item.to))" :aria-current="isCurrent(current, item.to) ? 'page' : undefined">
            <NavIcon :name="item.icon" :size="20" />{{ item.label }}
          </NuxtLink>
        </li>
      </ul>
    </div>
  </div>
</template>
