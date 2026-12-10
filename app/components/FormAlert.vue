<!-- Form-level error, announced when it appears. -->
<script setup lang="ts">
defineProps<{ message?: string }>();
</script>

<template>
  <div v-if="message" role="alert" class="bg-[#3a1712] border-l-4 border-(--bad) px-3 py-2 text-sm font-semibold">{{ message }}</div>
</template>
