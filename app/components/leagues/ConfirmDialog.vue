<!-- "Leave the league?", "Delete the league?": the text in the slot, then one request; a refusal stays in the dialog. -->
<script setup lang="ts">
import { ref, useTemplateRef } from 'vue';
import FormAlert from '~/components/FormAlert.vue';
import { messageOf } from '~/utils/leagues';
import LeagueDialog from './LeagueDialog.vue';

const props = defineProps<{ title: string; confirm: string; cancel: string; action: () => Promise<void> }>();
const frame = useTemplateRef<InstanceType<typeof LeagueDialog>>('frame');
const error = ref('');
const busy = ref(false);

function open() {
  error.value = '';
  frame.value?.open();
}
defineExpose({ open });

async function run() {
  error.value = '';
  busy.value = true;
  try {
    await props.action();
    frame.value?.close();
  } catch (err) {
    error.value = messageOf(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <LeagueDialog ref="frame" :title="title">
    <slot />
    <FormAlert :message="error" />
    <div class="flex flex-wrap justify-end gap-3 mt-1">
      <button type="button" class="btn btn-ghost rounded-lg" @click="frame?.close()">{{ cancel }}</button>
      <button type="button" class="btn btn-danger rounded-lg" :disabled="busy" @click="run">{{ confirm }}</button>
    </div>
  </LeagueDialog>
</template>
