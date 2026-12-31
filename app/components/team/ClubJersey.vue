<!--
  A player's jersey in his club's colours (utils/kits.ts): the club's tag over his number; without a number, the tag alone. A head coach: a
  shirt with a tie in the club's colours. Decorative: the name is next to it. The clip shapes and shading come from JerseyDefs.vue. Colours are
  attributes, not styles (the CSP allows no inline styles).
-->
<script setup lang="ts">
import { computed } from 'vue';
import { COACH_SHIRT, JERSEY_BODY, kitOf } from '~/utils/kits';

const props = defineProps<{ /** The club's key. */ teamCode: string; /** The abbreviation to show. */ tag: string; number?: string; coach?: boolean; size: 'sm' | 'md' | 'court' | 'lg' }>();
const kit = computed(() => kitOf(props.teamCode));
/** On stripes the text gets an edge in the shirt's colour. */
const halo = computed(() => (kit.value.pattern === 'stripes' ? kit.value.main : undefined));
const SIZE = { sm: 'w-10 h-[38px]', md: 'w-[46px] h-[43px]', court: 'w-[52px] h-[49px] sm:w-14 sm:h-[52px]', lg: 'w-16 h-[60px] sm:w-20 sm:h-[75px]' } as const;
const STRIPES = [7.5, 15, 44.5, 52];
const INSIDE = 'M24.5 1C28 4.5 36 4.5 39.5 1L38 13H26Z';
const TRIM = 'M17 2C18 12 16 20 8.5 25M47 2C46 12 48 20 55.5 25M24.5 1C25 9.5 27.5 14 32 14S39 9.5 39.5 1';
</script>

<template>
  <svg viewBox="0 0 64 60" :class="SIZE[size]" class="display font-bold block shrink-0 select-none" text-anchor="middle" aria-hidden="true" focusable="false">
    <template v-if="coach">
      <g clip-path="url(#jersey-coach)">
        <path :d="COACH_SHIRT" fill="#eef1f3" />
        <path d="M12 24L10.5 60M52 24L53.5 60" fill="none" stroke="#c3cbd1" stroke-width="1.4" />
        <path d="M27 9h10l-2.6 6 4.6 34L32 58l-7-9 4.6-34z" :fill="kit.tie ?? kit.main" />
        <path v-if="kit.tieStripe" d="M27.2 33L38 26v4.4L26.7 37.6zM26 43l13-8.4v4.4l-13.5 8.6z" :fill="kit.tieStripe" opacity=".85" />
        <path :d="COACH_SHIRT" fill="url(#jersey-shade)" opacity=".55" />
      </g>
      <path d="M24 4L20 9l8.5 9L32 9.5 35.5 18l8.5-9-4-5-8 5z" fill="#fff" stroke="#c3cbd1" stroke-width=".9" stroke-linejoin="round" />
      <path :d="COACH_SHIRT" fill="none" stroke="#fff" stroke-opacity=".38" stroke-width=".9" />
      <text x="15.8" y="32" font-size="8.4" fill="#2a3036">{{ tag }}</text>
    </template>
    <template v-else>
      <path :d="INSIDE" :fill="kit.main" />
      <path :d="INSIDE" fill="#000" opacity=".45" />
      <g clip-path="url(#jersey-body)">
        <path :d="JERSEY_BODY" :fill="kit.main" />
        <template v-if="kit.pattern === 'stripes'"><rect v-for="x in STRIPES" :key="x" :x="x" y="0" width="4.5" height="60" :fill="kit.alt" /></template>
        <path v-else-if="kit.pattern === 'piping'" d="M9 24h2.6L13 60h-2.8zM55 24h-2.6L51 60h2.8z" :fill="kit.alt" />
        <rect v-else-if="kit.pattern === 'halves'" x="32" y="0" width="32" height="60" :fill="kit.alt" />
        <rect v-else-if="kit.pattern === 'fade'" x="6" y="0" width="52" height="60" :fill="`url(#jersey-fade-${teamCode})`" />
        <path :d="TRIM" fill="none" :stroke="kit.trim" stroke-width="4.4" />
        <path :d="JERSEY_BODY" fill="url(#jersey-shade)" />
      </g>
      <!-- A faint light edge: a dark shirt stays visible on the dark page. -->
      <path :d="JERSEY_BODY" fill="none" stroke="#fff" stroke-opacity=".38" stroke-width=".9" />
      <g :fill="kit.ink" :stroke="halo" stroke-linejoin="round" paint-order="stroke">
        <template v-if="number">
          <text x="32" y="27" font-size="12" stroke-width="3">{{ tag }}</text>
          <!-- Two words, "OLY 12", as in the name of the button around it. -->
          {{ ' ' }}
          <text x="32" y="49" font-size="21" stroke-width="4">{{ number }}</text>
        </template>
        <text v-else x="32" y="41" font-size="17" stroke-width="4.5">{{ tag }}</text>
      </g>
    </template>
  </svg>
</template>
