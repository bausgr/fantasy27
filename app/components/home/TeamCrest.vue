<!-- A team crest, or the team code when there is no image or it fails to load. Decorative (the name is next to it). -->
<script setup lang="ts">
import { ref, watch } from 'vue';

const props = defineProps<{ code: string; url: string | null }>();
const broken = ref(false);
watch(
  () => props.url,
  () => (broken.value = false),
);
</script>

<template>
  <img v-if="url && !broken" :src="url" alt="" class="w-9 h-9 object-contain shrink-0" loading="lazy" decoding="async" @error="broken = true" />
  <span v-else class="crest-fallback w-9 h-9 shrink-0" aria-hidden="true">{{ code }}</span>
</template>
