<script setup lang="ts">
defineProps<{ locked: boolean }>();
</script>

<template>
  <span v-if="locked" class="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-amber-200 ring-inset" title="Edited in the panel: the sync keeps these values">
    <i class="fa-solid fa-lock text-[10px]" aria-hidden="true"></i>Locked
  </span>
  <span v-else class="text-xs text-slate-500">Synced</span>
</template>
