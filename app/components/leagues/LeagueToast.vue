<!-- "You joined the league": a short message, also read out. `show` on the component starts it. -->
<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue';
import TeamToast from '~/components/team/TeamToast.vue';

const toast = ref<{ kind: 'saved'; title: string; text: string } | null>(null);
let timer: ReturnType<typeof setTimeout> | undefined;
function show(title: string, text = '') {
  clearTimeout(timer);
  toast.value = { kind: 'saved', title, text };
  timer = setTimeout(() => (toast.value = null), 3000);
}
onBeforeUnmount(() => clearTimeout(timer));
defineExpose({ show });
</script>

<template>
  <p class="sr-only" role="status">{{ toast ? `${toast.title}. ${toast.text}` : '' }}</p>
  <TeamToast :toast="toast" />
</template>
