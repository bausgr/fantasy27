<!-- Status message (polite live region). The region stays in the page so changes are announced. -->
<script setup lang="ts">
withDefaults(defineProps<{ tone?: 'info' | 'good' }>(), { tone: 'info' });
</script>

<template>
  <div
    role="status"
    class="empty:hidden bg-(--panel-2) border-l-4 px-4 py-3 text-sm"
    :class="tone === 'good' ? 'border-(--good)' : 'border-(--orange)'"
  >
    <slot />
  </div>
</template>
