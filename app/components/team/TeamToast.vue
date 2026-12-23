<!--
  A short pop-up message under the header ("You can't buy Mintz" and why, "Team saved"); the page takes it away after 3 seconds. It
  takes no clicks. Hidden from screen readers: the page's live region says the same.
-->
<script setup lang="ts">
defineProps<{ toast: { kind: 'refused' | 'saved'; title: string; text: string } | null }>();
</script>

<template>
  <div class="fixed inset-x-0 top-20 z-40 px-4 lg:pl-64 flex justify-center pointer-events-none" aria-hidden="true">
    <Transition name="toast">
      <div v-if="toast" class="flex items-center gap-3 w-full max-w-md bg-(--panel) border border-(--line) border-l-4 rounded-lg px-4 py-3 shadow-2xl" :class="toast.kind === 'saved' ? 'border-l-[#7fd88f]' : 'border-l-[#ff5c5c]'" data-testid="toast">
        <span class="shrink-0 w-9 h-9 rounded-full grid place-items-center" :class="toast.kind === 'saved' ? 'bg-[#7fd88f] text-(--ink)' : 'bg-[#ff5c5c] text-(--ink)'">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
            <path v-if="toast.kind === 'saved'" d="M5 12.5l4.5 4.5L19 7.5" />
            <template v-else><circle cx="12" cy="12" r="9" /><path d="M5.8 5.8l12.4 12.4" /></template>
          </svg>
        </span>
        <div class="min-w-0">
          <p class="display font-bold text-xl leading-tight">{{ toast.title }}</p>
          <p class="text-sm text-(--muted)">{{ toast.text }}</p>
        </div>
      </div>
    </Transition>
  </div>
</template>
