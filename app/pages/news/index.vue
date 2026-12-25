<script setup lang="ts">
// News: the newest item as the featured one, then a grid. Published items only (the API checks).
import { computed } from 'vue';
import CourtLines from '~/components/CourtLines.vue';
import NewsCardLink from '~/components/NewsCardLink.vue';
import { usePublicContent } from '~/composables/usePublicContent';
import type { NewsPage } from '~/types/api';
import { formatDay } from '~/utils/game';

definePageMeta({ layout: 'app' });
useHead({ title: 'News' });

const route = useRoute();
const page = computed(() => {
  const n = Number(route.query.page);
  return Number.isInteger(n) && n > 1 ? n : 1;
});
const { data, loading, error } = usePublicContent<NewsPage>(() => `/api/public/news?page=${page.value}`);
const featured = computed(() => (page.value === 1 ? (data.value?.items[0] ?? null) : null));
const rest = computed(() => (featured.value ? (data.value?.items.slice(1) ?? []) : (data.value?.items ?? [])));
</script>

<template>
  <div class="mx-auto max-w-[1100px] px-4 md:px-6 py-8">
    <h1 class="display font-bold text-4xl md:text-5xl mb-6">News</h1>
    <p v-if="error" class="slab px-4 py-3" role="alert">{{ error }}</p>
    <p v-else-if="loading && !data" class="text-(--muted)">Loading…</p>
    <p v-else-if="data && !data.items.length && data.total > 0" class="text-(--muted)">No more news. <NuxtLink to="/news" class="underline underline-offset-4 hover:text-(--orange)">Back to the latest</NuxtLink></p>
    <p v-else-if="data && !data.items.length" class="text-(--muted)">No news yet.</p>
    <template v-if="data">
      <article v-if="featured" class="court rounded-md border border-(--line) mb-8" aria-labelledby="featured-title">
        <CourtLines />
        <div class="relative px-6 py-10 md:px-10 md:py-14 max-w-[720px]">
          <p class="text-xs font-bold uppercase tracking-wider text-(--orange)">Latest · {{ formatDay(featured.publishedAt, { day: 'numeric', month: 'long' }) }}</p>
          <h2 id="featured-title" class="display font-extrabold text-5xl md:text-6xl leading-[0.95] mt-2">{{ featured.title }}</h2>
          <p class="text-lg mt-4">{{ featured.summary }}</p>
          <NuxtLink :to="`/news/${featured.slug}`" class="btn btn-orange tag mt-6">Read more<span class="sr-only">: {{ featured.title }}</span></NuxtLink>
        </div>
      </article>
      <ul v-if="rest.length" class="grid gap-4 md:grid-cols-3">
        <li v-for="item in rest" :key="item.slug"><NewsCardLink :item="item" heading-level="h2" /></li>
      </ul>
      <nav v-if="data.pages > 1" aria-label="News pages" class="mt-8 flex items-center justify-between gap-3">
        <NuxtLink v-if="page > 1" :to="page === 2 ? '/news' : `/news?page=${page - 1}`" class="btn btn-ghost">Newer</NuxtLink>
        <span v-else></span>
        <span class="text-sm text-(--muted)">Page {{ data.page }} of {{ data.pages }}</span>
        <NuxtLink v-if="page < data.pages" :to="`/news?page=${page + 1}`" class="btn btn-ghost">Older</NuxtLink>
        <span v-else></span>
      </nav>
    </template>
  </div>
</template>
