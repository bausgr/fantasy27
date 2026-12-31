<!--
  The scrolling line with the latest headlines, above Leaders on Home. The list is there twice, so that the second copy follows
  the first without a gap; the copy is for the eye and the mouse only. It moves without end, so it has a pause button (WCAG 2.2.2),
  and waits under the mouse. A headline reached with the keyboard is scrolled to the start of the line. With reduced motion it stands still and is scrolled by hand.
-->
<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue';
import { useMediaQuery } from '~/composables/useMediaQuery';
import { usePublicContent } from '~/composables/usePublicContent';
import type { NewsPage } from '~/types/api';

const { data, loading } = usePublicContent<NewsPage>(() => '/api/public/news');
const items = computed(() => data.value?.items ?? []);
const paused = ref(false);
const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
/** About the same speed for a few short headlines as for many long ones. */
const duration = computed(() => `${Math.max(20, Math.round(items.value.reduce((sum, n) => sum + n.title.length + 5, 0) * 0.16))}s`);

const view = useTemplateRef('view');
function onFocusIn(e: FocusEvent) {
  const link = e.target as HTMLElement;
  // The animation has stopped by now (main.css), so the positions are the ones without it.
  if (view.value && link.matches(':focus-visible')) view.value.scrollLeft += link.getBoundingClientRect().left - view.value.getBoundingClientRect().left;
}
/** Back to the start once the focus has left the line, or the animation would show an empty end. */
function onFocusOut(e: FocusEvent) {
  if (view.value && !reducedMotion.value && !view.value.contains(e.relatedTarget as Node | null)) view.value.scrollLeft = 0;
}
</script>

<template>
  <!-- The place is kept while the news loads, so that the page doesn't jump. -->
  <section v-if="loading || items.length" aria-label="Headlines" class="news-line flex items-stretch h-12 rounded-[10px] overflow-hidden bg-(--orange) text-(--ink)">
    <NuxtLink to="/news" class="shrink-0 flex items-center px-4 bg-(--text) display font-extrabold uppercase hover:bg-white" aria-label="News, all items">News</NuxtLink>
    <div ref="view" class="news-line-view flex-1 min-w-0 flex items-center" @focusin="onFocusIn" @focusout="onFocusOut">
      <div v-if="items.length" class="news-line-track flex" :class="{ 'is-paused': paused }" :style="{ animationDuration: duration }">
        <ul v-for="copy in reducedMotion ? 1 : 2" :key="copy" class="flex shrink-0 justify-around" :aria-hidden="copy === 2 || undefined">
          <li v-for="item in items" :key="item.slug" class="flex items-center">
            <NuxtLink :to="`/news/${item.slug}`" class="flex items-center h-12 px-5 font-semibold whitespace-nowrap hover:underline underline-offset-4" :tabindex="copy === 2 ? -1 : undefined">{{ item.title }}</NuxtLink>
            <span class="w-1.5 h-1.5 rounded-full bg-(--ink)/50" aria-hidden="true"></span>
          </li>
        </ul>
      </div>
    </div>
    <button v-if="items.length && !reducedMotion" type="button" class="shrink-0 w-12 grid place-items-center bg-(--text) hover:bg-white" :aria-label="paused ? 'Play headlines' : 'Pause headlines'" @click="paused = !paused">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path :d="paused ? 'M7 4l13 8-13 8z' : 'M6 4h4v16H6zM14 4h4v16h-4z'" /></svg>
    </button>
  </section>
</template>
