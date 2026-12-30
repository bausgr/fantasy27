<!-- A news item in a list: date, title and summary, linking to the item. -->
<script setup lang="ts">
import type { NewsCard } from '~/types/api';
import { formatDay } from '~/utils/game';

withDefaults(defineProps<{ item: NewsCard; compact?: boolean; headingLevel?: 'h2' | 'h3' }>(), { compact: false, headingLevel: 'h3' });
</script>

<template>
  <NuxtLink :to="`/news/${item.slug}`" class="block bg-(--panel) hover:bg-(--panel-2) rounded-md h-full px-4 py-3">
    <span class="text-xs font-bold uppercase tracking-wider text-(--orange)">{{ formatDay(item.publishedAt, { day: 'numeric', month: 'long', year: 'numeric' }) }}</span>
    <component :is="headingLevel" class="display font-bold leading-tight mt-1" :class="compact ? 'text-xl' : 'text-2xl'">{{ item.title }}</component>
    <p v-if="!compact" class="mt-2 text-(--muted)">{{ item.summary }}</p>
  </NuxtLink>
</template>
