<!-- A headshot (a head coach: his club's crest, on a light plate so dark crests stay visible), or the player's position when there is none or it fails to load. Decorative: the name is next to it. -->
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { smallImage } from '@shared/images';

const props = defineProps<{ url: string | null; crest?: string | null; label: string; size: 'xs' | 'sm' | 'md' | 'court' | 'lg' }>();
const src = computed(() => {
  const url = props.crest || props.url;
  return url ? smallImage(url) : null;
});
const broken = ref(false);
watch(src, () => (broken.value = false));
const SIZE = { xs: 'w-8 h-8', sm: 'w-10 h-10', md: 'w-11 h-11', court: 'w-10 h-10 sm:w-11 sm:h-11', lg: 'w-12 h-12 sm:w-16 sm:h-16' } as const;
</script>

<template>
  <img v-if="src && !broken" :src="src" alt="" :class="[SIZE[size], crest ? 'object-contain p-1 bg-(--text)' : 'object-cover object-top bg-(--panel-2)']" class="rounded-full shrink-0" draggable="false" loading="lazy" decoding="async" @error="broken = true" />
  <span v-else :class="SIZE[size]" class="crest-fallback rounded-full shrink-0" aria-hidden="true">{{ label }}</span>
</template>
