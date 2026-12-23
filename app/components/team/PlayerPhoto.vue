<!-- A headshot, or the player's position when there is none or it fails to load. Decorative: the name is next to it. -->
<script setup lang="ts">
import { ref, watch } from 'vue';

const props = defineProps<{ url: string | null; label: string; size: 'xs' | 'sm' | 'md' | 'court' | 'lg' }>();
const broken = ref(false);
watch(
  () => props.url,
  () => (broken.value = false),
);
const SIZE = { xs: 'w-8 h-8', sm: 'w-10 h-10', md: 'w-11 h-11', court: 'w-11 h-11 sm:w-12 sm:h-12', lg: 'w-12 h-12 sm:w-16 sm:h-16' } as const;
</script>

<template>
  <img v-if="url && !broken" :src="url" alt="" :class="SIZE[size]" class="rounded-full object-cover object-top bg-(--panel-2) shrink-0" draggable="false" loading="lazy" decoding="async" @error="broken = true" />
  <span v-else :class="SIZE[size]" class="crest-fallback rounded-full shrink-0" aria-hidden="true">{{ label }}</span>
</template>
