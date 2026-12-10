<script setup lang="ts">
defineProps<{ loading: boolean; error: string | null; empty?: boolean; emptyText?: string }>();
</script>

<template>
  <p v-if="error" class="px-4 py-8 text-center text-sm text-rose-800" role="alert">{{ error }}</p>
  <p v-else-if="loading && empty" class="px-4 py-8 text-center text-sm text-slate-600">Loading…</p>
  <p v-else-if="empty" class="px-4 py-8 text-center text-sm text-slate-600">{{ emptyText ?? 'Nothing found.' }}</p>
</template>
