<!-- A league's code with Copy. Where the browser refuses the clipboard, the code can still be selected. -->
<script setup lang="ts">
import { ref, watch } from 'vue';
import LeagueIcon from './LeagueIcon.vue';

const props = defineProps<{ code: string }>();
const result = ref<'' | 'copied' | 'failed'>('');
watch(
  () => props.code,
  () => (result.value = ''),
);

async function copy() {
  try {
    await navigator.clipboard.writeText(props.code);
    result.value = 'copied';
  } catch {
    result.value = 'failed';
  }
}
</script>

<template>
  <div class="grid gap-1.5">
    <div class="grid grid-cols-[minmax(0,1fr)_auto] bg-(--ink) border border-(--line) rounded-lg">
      <output class="display font-bold text-2xl sm:text-3xl tracking-[.08em] px-4 py-3 text-center select-all" aria-label="League code">{{ code }}</output>
      <button type="button" class="btn btn-orange !min-h-14 rounded-r-[7px]" @click="copy">
        <LeagueIcon :name="result === 'copied' ? 'check' : 'copy'" />{{ result === 'copied' ? 'Copied' : 'Copy' }}
      </button>
    </div>
    <p role="status" :class="result === 'failed' ? 'text-sm' : 'sr-only'">{{ result === 'copied' ? 'Code copied.' : result === 'failed' ? 'Your browser did not copy it. Select the code and copy it yourself.' : '' }}</p>
  </div>
</template>
