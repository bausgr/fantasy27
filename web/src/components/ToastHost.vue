<script setup lang="ts">
import { useToastStore } from '@/stores/toast';

const toast = useToastStore();
</script>

<template>
  <div class="pointer-events-none fixed right-4 bottom-4 z-50 flex w-[min(24rem,calc(100%-2rem))] flex-col gap-2" aria-live="polite" role="status">
    <div
      v-for="item in toast.toasts"
      :key="item.id"
      class="pointer-events-auto flex items-start gap-3 rounded-xl px-4 py-3 text-sm shadow-lg ring-1"
      :class="item.kind === 'error' ? 'bg-rose-50 text-rose-900 ring-rose-200' : 'bg-white text-slate-800 ring-slate-200'"
    >
      <i class="fa-solid mt-0.5" :class="item.kind === 'error' ? 'fa-circle-exclamation text-rose-700' : 'fa-circle-check text-emerald-700'" aria-hidden="true"></i>
      <p class="flex-1">{{ item.text }}</p>
      <button type="button" class="-my-1 -mr-2 h-7 w-7 rounded-lg text-slate-500 hover:bg-slate-100" aria-label="Dismiss" @click="toast.dismiss(item.id)">
        <i class="fa-solid fa-xmark" aria-hidden="true"></i>
      </button>
    </div>
  </div>
</template>
