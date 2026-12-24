<!-- What a stats column means, just above its title. The parent places it (fixed to the window) and opens and closes it. -->
<script setup lang="ts">
defineProps<{ text: string }>();
</script>

<template>
  <span id="column-tip" role="tooltip" class="fixed z-30 -translate-x-1/2 pb-1 whitespace-nowrap">
    <span class="block rounded-lg border border-(--line) bg-(--panel-2) px-3 py-1.5 text-xs font-semibold text-(--text) shadow-lg shadow-black/50">{{ text }}</span>
  </span>
</template>
