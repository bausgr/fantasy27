<script setup lang="ts">
withDefaults(defineProps<{ to?: string; size?: 'md' | 'lg' }>(), { to: '/', size: 'md' });
</script>

<template>
  <NuxtLink :to="to" class="flex items-center gap-2">
    <span
      class="tag bg-(--orange) text-(--on-orange) display font-extrabold leading-none"
      :class="size === 'lg' ? 'text-2xl px-3 py-2' : 'text-xl px-3 py-1.5'"
      aria-hidden="true"
    >F27</span>
    <span class="display font-bold" :class="size === 'lg' ? 'text-2xl' : 'text-xl'">Fantasy27</span>
  </NuxtLink>
</template>
