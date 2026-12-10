<script setup lang="ts">
const page = defineModel<number>({ required: true });
defineProps<{ pages: number; total: number; label?: string }>();
</script>

<template>
  <nav class="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-sm text-slate-600" aria-label="Pagination">
    <p class="num">{{ total }} {{ label ?? 'rows' }} · page {{ page }} of {{ pages }}</p>
    <div class="flex gap-2">
      <button type="button" class="btn-secondary h-9" :disabled="page <= 1" @click="page--">
        <i class="fa-solid fa-chevron-left text-xs" aria-hidden="true"></i>Previous
      </button>
      <button type="button" class="btn-secondary h-9" :disabled="page >= pages" @click="page++">
        Next<i class="fa-solid fa-chevron-right text-xs" aria-hidden="true"></i>
      </button>
    </div>
  </nav>
</template>
