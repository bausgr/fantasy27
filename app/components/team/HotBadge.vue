<!-- Hot: a red fire on gold, when the player's Round score beat his own price in each of his last 3 Rounds. -->
<script setup lang="ts">
defineProps<{ small?: boolean }>();
</script>

<template>
  <span class="hot" :class="{ sm: small }" title="Hot: beat his price 3 Rounds in a row">
    <svg viewBox="0 0 24 24" :width="small ? 13 : 11" :height="small ? 13 : 11" aria-hidden="true">
      <path
        fill="currentColor"
        d="M12.6 2.5c.4 3-1.6 4.5-3 6.3C8.2 10.6 7 12.4 7 15a5 5 0 0 0 10 0c0-2.3-1-4-2.2-5.2.1 1.6-.5 2.8-1.6 3.4.5-3.6-.4-7.8-.6-10.7zM12 21a3 3 0 0 1-3-3c0-1.6 1.2-2.6 2-3.6.1 1.4 1.2 2.1 2.2 2.1.5.6.8 1.3.8 1.9a3 3 0 0 1-2 2.6z"
      />
    </svg>
    <span class="sr-only">Hot: beat his price 3 Rounds in a row</span>
  </span>
</template>
