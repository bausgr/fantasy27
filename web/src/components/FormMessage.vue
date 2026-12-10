<script setup lang="ts">
defineProps<{ message?: string | null }>();
</script>

<template>
  <p v-if="message" class="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800" role="alert">{{ message }}</p>
</template>
