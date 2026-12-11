<!-- Plain text from the admin panel as paragraphs and lists (blank lines, "- " items). Never HTML. -->
<script setup lang="ts">
import { computed } from 'vue';
import { textBlocks } from '@shared/content';

const props = defineProps<{ text: string }>();
const blocks = computed(() => textBlocks(props.text));
</script>

<template>
  <div class="prose-f27">
    <template v-for="(block, i) in blocks" :key="i">
      <ul v-if="block.kind === 'list'">
        <li v-for="(item, j) in block.items" :key="j">{{ item }}</li>
      </ul>
      <p v-else>{{ block.text }}</p>
    </template>
  </div>
</template>
