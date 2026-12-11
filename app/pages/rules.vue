<script setup lang="ts">
// Rules: the sections edited in the admin panel ({tokens} filled in from the game settings), with the PIR table,
// the coach table and the availability legend drawn by the app under the sections that name them.
import { computed, nextTick, watch } from 'vue';
import { fillTokens } from '@shared/content';
import AvailabilityBar from '~/components/AvailabilityBar.vue';
import TextBlocks from '~/components/TextBlocks.vue';
import { usePublicContent } from '~/composables/usePublicContent';
import type { RulesData } from '~/types/api';

definePageMeta({ layout: 'app' });
useHead({ title: 'Rules' });

const route = useRoute();
const { data, loading, error } = usePublicContent<RulesData>(() => '/api/public/rules');
const sections = computed(() =>
  (data.value?.sections ?? []).map((s) => ({ ...s, heading: fillTokens(s.heading, data.value!.values), body: fillTokens(s.body, data.value!.values) })),
);
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0');

/** The element for the address bar's #anchor; a malformed escape ("#%E0") is simply ignored. */
function hashTarget(hash: string): HTMLElement | null {
  try {
    return document.getElementById(decodeURIComponent(hash.slice(1)));
  } catch {
    return null;
  }
}

// The sections arrive after the first render, so jump to #anchor once they are there.
watch(data, async () => {
  if (!route.hash) return;
  await nextTick();
  hashTarget(route.hash)?.scrollIntoView();
});
</script>

<template>
  <div class="mx-auto max-w-[1200px] px-4 md:px-6 py-8 grid gap-8 lg:grid-cols-[14rem_minmax(0,1fr)]">
    <div class="lg:sticky lg:top-24 self-start">
      <h1 class="display font-bold text-4xl md:text-5xl mb-4">Rules</h1>
      <nav v-if="sections.length" aria-label="Rules sections">
        <ol class="grid gap-0.5 text-sm">
          <li v-for="s in sections" :key="s.anchor">
            <a :href="`#${s.anchor}`" class="block px-3 py-2 min-h-10 text-(--muted) hover:text-(--text) hover:bg-(--panel)">{{ s.heading }}</a>
          </li>
        </ol>
      </nav>
    </div>
    <div class="grid gap-10 max-w-[760px] min-w-0 content-start">
      <p v-if="error" class="slab px-4 py-3" role="alert">{{ error }}</p>
      <p v-else-if="loading" class="text-(--muted)">Loading…</p>
      <section v-for="s in sections" :id="s.anchor" :key="s.anchor" :aria-labelledby="`${s.anchor}-h`" class="scroll-mt-24">
        <h2 :id="`${s.anchor}-h`" class="display font-bold text-3xl mb-2">{{ s.heading }}</h2>
        <TextBlocks :text="s.body" class="text-(--text)/90" />
        <div v-if="s.anchor === 'scoring' && data" class="slab relative overflow-x-auto my-3">
          <table class="w-full text-sm">
            <caption class="sr-only">Player actions and points</caption>
            <thead><tr class="text-left text-(--muted)"><th scope="col" class="px-3 py-2">Action</th><th scope="col" class="px-3 py-2 text-right">Points</th></tr></thead>
            <tbody>
              <tr v-for="row in data.tables.pir" :key="row.action" class="border-t border-(--line)">
                <td class="px-3 py-1.5">{{ row.action }}</td><td class="px-3 py-1.5 text-right tabular-nums">{{ signed(row.points) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="s.anchor === 'coach' && data" class="slab relative overflow-x-auto my-3">
          <table class="w-full text-sm">
            <caption class="sr-only">Coach points by result</caption>
            <thead>
              <tr class="text-left text-(--muted)">
                <th scope="col" class="px-3 py-2">Result</th><th scope="col" class="px-3 py-2 text-right">Win</th><th scope="col" class="px-3 py-2 text-right">Loss</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in data.tables.coach" :key="row.result" class="border-t border-(--line)">
                <td class="px-3 py-1.5">{{ row.result }}</td>
                <td class="px-3 py-1.5 text-right tabular-nums">{{ signed(row.win) }}</td>
                <td class="px-3 py-1.5 text-right tabular-nums">{{ signed(row.loss) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <ul v-if="s.anchor === 'availability' && data" class="grid gap-2 mt-3" aria-label="Availability statuses">
          <li v-for="a in data.tables.availability" :key="a.status"><AvailabilityBar :status="a.status" :label="a.label" /></li>
        </ul>
      </section>
    </div>
  </div>
</template>
