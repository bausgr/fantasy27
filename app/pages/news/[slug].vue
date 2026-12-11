<script setup lang="ts">
// One news item. The body is plain text (paragraphs), never HTML.
import { ref, watch } from 'vue';
import TextBlocks from '~/components/TextBlocks.vue';
import { usePublicContent } from '~/composables/usePublicContent';
import type { NewsItem } from '~/types/api';
import { formatDay } from '~/utils/game';

definePageMeta({ layout: 'app' });

const route = useRoute();
const { data: item, loading, error, notFound } = usePublicContent<NewsItem>(() => `/api/public/news/${encodeURIComponent(String(route.params.slug))}`);
const imageBroken = ref(false);
watch(item, () => (imageBroken.value = false));
useHead(() => ({ title: item.value?.title ?? (notFound.value ? 'News item not found' : 'News') }));
</script>

<template>
  <article class="mx-auto max-w-[760px] px-4 md:px-6 py-8" aria-labelledby="news-title">
    <NuxtLink to="/news" class="text-sm font-semibold underline underline-offset-4 hover:text-(--orange)">All news</NuxtLink>
    <template v-if="item">
      <p class="mt-6 text-xs font-bold uppercase tracking-wider text-(--orange)">{{ formatDay(item.publishedAt, { day: 'numeric', month: 'long', year: 'numeric' }) }}</p>
      <h1 id="news-title" class="display font-extrabold text-4xl md:text-6xl leading-[0.95] mt-2">{{ item.title }}</h1>
      <p v-if="item.summary" class="text-lg text-(--muted) mt-4">{{ item.summary }}</p>
      <img v-if="item.imageUrl && !imageBroken" :src="item.imageUrl" alt="" class="mt-6 w-full max-h-[420px] object-cover border border-(--line)" @error="imageBroken = true" />
      <TextBlocks :text="item.body" class="mt-6 text-lg" />
    </template>
    <template v-else-if="notFound">
      <h1 id="news-title" class="display font-bold text-4xl mt-6">News item not found</h1>
      <p class="mt-3 text-(--muted)">It may have been moved or taken down.</p>
    </template>
    <template v-else>
      <h1 id="news-title" class="sr-only">News</h1>
      <p v-if="error" class="slab px-4 py-3 mt-6" role="alert">{{ error }}</p>
      <p v-else-if="loading" class="mt-6 text-(--muted)">Loading…</p>
    </template>
  </article>
</template>
