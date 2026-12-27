<!-- The clip shapes and shading every ClubJersey on the page points to by id. Once per page, in the `app` layout. -->
<script setup lang="ts">
import { COACH_SHIRT, JERSEY_BODY, KITS } from '~/utils/kits';

const FADES = Object.entries(KITS).filter(([, kit]) => kit.pattern === 'fade');
</script>

<template>
  <!-- Not display: none, or browsers drop the gradients. -->
  <svg width="0" height="0" class="absolute" aria-hidden="true" focusable="false">
    <defs>
      <clipPath id="jersey-body"><path :d="JERSEY_BODY" /></clipPath>
      <clipPath id="jersey-coach"><path :d="COACH_SHIRT" /></clipPath>
      <linearGradient id="jersey-shade">
        <stop offset=".1" stop-color="#000" stop-opacity=".16" />
        <stop offset=".32" stop-color="#fff" stop-opacity=".1" />
        <stop offset=".62" stop-color="#fff" stop-opacity="0" />
        <stop offset=".9" stop-color="#000" stop-opacity=".18" />
      </linearGradient>
      <linearGradient v-for="[code, kit] in FADES" :id="`jersey-fade-${code}`" :key="code" x2="0" y2="1">
        <stop offset=".45" :stop-color="kit.alt" stop-opacity="0" />
        <stop offset="1" :stop-color="kit.alt" />
      </linearGradient>
    </defs>
  </svg>
</template>
