<!-- A team crest, or the team code when there is no image or it fails to load. Decorative (the name is next to it). -->
<script setup lang="ts">
import { ref, watch } from 'vue';

const props = withDefaults(defineProps<{ code: string; url: string | null; size?: string }>(), { size: 'w-9 h-9' });
/** Clubs whose logo is all black: a thin white outline on the dark page (`.crest-outline` in main.css). */
const BLACK_LOGOS = ['ASV'];
const broken = ref(false);
watch(
  () => props.url,
  () => (broken.value = false),
);
</script>

<template>
  <img v-if="url && !broken" :src="url" alt="" :class="[size, { 'crest-outline': BLACK_LOGOS.includes(code) }]" class="object-contain shrink-0" loading="lazy" decoding="async" @error="broken = true" />
  <span v-else :class="size" class="crest-fallback shrink-0" aria-hidden="true">{{ code }}</span>
</template>
