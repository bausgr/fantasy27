<script setup lang="ts">
// Prizes for the current season, from the admin panel's Prizes page, best rank first.
import { ref } from 'vue';
import CourtLines from '~/components/CourtLines.vue';
import { usePublicContent } from '~/composables/usePublicContent';
import type { PublicPrize } from '~/types/api';
import { placeLabel } from '~/utils/game';

definePageMeta({ layout: 'app' });
useHead({ title: 'Prizes' });

const { data, loading, error } = usePublicContent<{ season: string; items: PublicPrize[] }>(() => '/api/public/prizes');
const brokenImages = ref(new Set<number>());
</script>

<template>
  <div class="mx-auto max-w-[1100px] px-4 md:px-6 py-8">
    <h1 class="display font-bold text-4xl md:text-5xl mb-2">Prizes</h1>
    <p class="text-(--muted) mb-8 max-w-[60ch]">The best managers of the season win. Prizes are set by the Fantasy Land team and may change before the season ends.</p>
    <p v-if="error" class="slab px-4 py-3" role="alert">{{ error }}</p>
    <p v-else-if="loading" class="text-(--muted)">Loading…</p>
    <p v-else-if="data && !data.items.length" class="slab px-5 py-4 text-(--muted)">Prizes for this season are announced soon.</p>
    <section v-if="data?.items.length" aria-labelledby="season-h">
      <h2 id="season-h" class="display font-bold text-3xl mb-4">Season prizes · Global League</h2>
      <ol class="grid gap-3 md:grid-cols-3">
        <li v-for="(prize, i) in data.items" :key="prize.id" class="slab relative overflow-hidden px-5 py-6" :class="{ court: i === 0 }">
          <CourtLines v-if="i === 0" />
          <div class="relative">
            <p class="num text-6xl" :class="i === 0 ? 'text-(--orange)' : 'text-(--muted)'">{{ placeLabel(prize.rankFrom, prize.rankTo) }}<span class="sr-only"> place</span></p>
            <h3 class="display font-bold text-2xl">{{ prize.title }}</h3>
            <p v-if="prize.description" class="text-(--muted) whitespace-pre-line">{{ prize.description }}</p>
            <img
              v-if="prize.imageUrl && !brokenImages.has(prize.id)"
              :src="prize.imageUrl"
              alt=""
              class="mt-4 w-full max-h-48 object-contain"
              loading="lazy"
              @error="brokenImages = new Set([...brokenImages, prize.id])"
            />
          </div>
        </li>
      </ol>
    </section>
  </div>
</template>
