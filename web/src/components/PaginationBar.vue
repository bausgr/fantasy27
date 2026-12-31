<script setup lang="ts">
const page = defineModel<number>({ required: true });
const props = defineProps<{ pages: number; total: number; label?: string }>();

/** At the ends the buttons do nothing but stay focusable (aria-disabled), or the keyboard focus would be lost. */
function goTo(n: number) {
  if (n >= 1 && n <= props.pages) page.value = n;
}
const BTN = 'btn-secondary h-9 aria-disabled:cursor-not-allowed aria-disabled:opacity-60';
</script>

<template>
  <nav class="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-sm text-slate-600" aria-label="Pagination">
    <p class="num">{{ total }} {{ label ?? 'rows' }} · page {{ page }} of {{ pages }}</p>
    <div class="flex gap-2">
      <button type="button" :class="BTN" :aria-disabled="page <= 1" @click="goTo(page - 1)">
        <i class="fa-solid fa-chevron-left text-xs" aria-hidden="true"></i>Previous
      </button>
      <button type="button" :class="BTN" :aria-disabled="page >= pages" @click="goTo(page + 1)">
        Next<i class="fa-solid fa-chevron-right text-xs" aria-hidden="true"></i>
      </button>
    </div>
  </nav>
</template>
