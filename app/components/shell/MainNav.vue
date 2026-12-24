<!-- The sidebar and More-drawer navigation: the main pages, Classic fantasy (my teams, Rankings, Create team) and the Draft placeholder. -->
<script setup lang="ts">
import { useId } from 'vue';
import NavIcon from './NavIcon.vue';
import CreateTeamLink from '~/components/CreateTeamLink.vue';
import { useUserteamsStore } from '~/stores/userteams';
import { isCurrent, MAIN_NAV } from '~/utils/nav';
import { teamPath } from '~/utils/team';

defineProps<{ current: string; signedIn: boolean }>();
// The nav renders twice (sidebar and phone drawer), so the heading id must be unique per copy.
const classicId = useId();
/** The player's teams (loaded by the app layout once signed in). */
const userteams = useUserteamsStore();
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
    <li v-for="t in signedIn ? userteams.teams : []" :key="t.id">
      <NuxtLink :to="teamPath(t)" :class="linkClass(isCurrent(current, `/team/${t.id}`))" :aria-current="isCurrent(current, `/team/${t.id}`) ? 'page' : undefined">
        <NavIcon name="team" :size="20" />{{ t.name }}
      </NuxtLink>
    </li>
    <li>
      <NuxtLink to="/rankings" :class="linkClass(isCurrent(current, '/rankings'))" :aria-current="isCurrent(current, '/rankings') ? 'page' : undefined">
        <NavIcon name="rankings" :size="20" />Rankings
      </NuxtLink>
    </li>
    <li>
      <CreateTeamLink :class="[linkClass(isCurrent(current, '/create-team')), 'w-full']" :aria-current="isCurrent(current, '/create-team') ? 'page' : undefined">
        <NavIcon name="plus" :size="20" />Create team<span v-if="signedIn && userteams.list" class="ml-auto text-xs font-normal">{{ userteams.teams.length }} of {{ userteams.maxTeams }}</span>
      </CreateTeamLink>
    </li>
  </ul>
  <p class="px-4 mt-6 mb-1 text-xs font-bold uppercase tracking-wider text-(--muted)">Draft leagues</p>
  <p class="px-4 text-sm text-(--muted)">Coming later.</p>
</template>
