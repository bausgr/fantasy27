<!-- No saved team yet: the way to create or finish one. -->
<script setup lang="ts">
import CreateTeamLink from '~/components/CreateTeamLink.vue';

defineProps<{ unfinished: { id: number; name: string } | null; error?: string }>();
</script>

<template>
  <p v-if="error" role="alert">{{ error }}</p>
  <template v-else-if="unfinished">
    <p>Save <b>{{ unfinished.name }}</b> first. Only a team with players can be in a league.</p>
    <NuxtLink :to="`/team/${unfinished.id}/roster`" class="btn btn-orange rounded-md justify-self-start">Pick your players</NuxtLink>
  </template>
  <template v-else>
    <p>You need a team to be in a league.</p>
    <CreateTeamLink class="btn btn-orange rounded-md justify-self-start">Create team</CreateTeamLink>
  </template>
</template>
