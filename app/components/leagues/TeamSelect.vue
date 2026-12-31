<!-- "Your team", only for a player with two saved teams. -->
<script setup lang="ts">
defineProps<{ id: string; teams: { id: number; name: string }[] }>();
const teamId = defineModel<number | null>({ required: true });
</script>

<template>
  <div v-if="teams.length > 1" class="grid gap-1.5">
    <label :for="id" class="font-semibold">Your team</label>
    <select :id="id" v-model="teamId" class="field rounded-lg">
      <option v-for="t in teams" :key="t.id" :value="t.id">{{ t.name }}</option>
    </select>
  </div>
</template>
