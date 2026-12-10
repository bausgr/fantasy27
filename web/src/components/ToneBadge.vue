<script setup lang="ts">
import { TONE } from '@/lib/game';

defineProps<{ tone: keyof typeof TONE; label: string }>();
</script>

<template>
  <span class="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset" :class="TONE[tone]">{{ label }}</span>
</template>
