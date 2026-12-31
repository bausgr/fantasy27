<!-- Right after Create league ("Your league is ready"), and Invite on the owner's league page, where a new code can stop the old one. -->
<script setup lang="ts">
import { ref, useTemplateRef } from 'vue';
import FormAlert from '~/components/FormAlert.vue';
import { apiRequest } from '~/composables/useApi';
import { messageOf } from '~/utils/leagues';
import CodeBox from './CodeBox.vue';
import LeagueDialog from './LeagueDialog.vue';

const props = defineProps<{ mode: 'created' | 'invite'; leagueId: number; name: string; code: string | null }>();
/** `done`: the created dialog is closed, in any way. `renewed`: the league has a new code. */
const emit = defineEmits<{ done: []; renewed: [code: string] }>();
const frame = useTemplateRef<InstanceType<typeof LeagueDialog>>('frame');
const error = ref('');
const message = ref('');
const busy = ref(false);

function open() {
  error.value = message.value = '';
  frame.value?.open();
}
defineExpose({ open });

async function renew() {
  error.value = message.value = '';
  busy.value = true;
  try {
    const { code } = await apiRequest<{ code: string }>(`/api/leagues/${props.leagueId}/new-code`, { method: 'POST' });
    emit('renewed', code);
    message.value = 'New code made. The old one no longer works.';
  } catch (err) {
    error.value = messageOf(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <LeagueDialog v-if="mode === 'created'" ref="frame" :title="code ? 'Your league is ready' : 'Your league is open'" @close="emit('done')">
    <template v-if="code">
      <p class="break-words"><b>{{ name }}</b> is created. Send this code to your friends: they enter it under “Join with a code”.</p>
      <CodeBox :code="code" />
      <p class="text-sm text-(--muted)">You can see the code again at any time under Invite.</p>
    </template>
    <p v-else class="break-words"><b>{{ name }}</b> is created. Every player can now find it in Public leagues.</p>
    <div class="flex justify-end mt-1">
      <button type="button" class="btn rounded-lg" :class="code ? 'btn-ghost' : 'btn-orange'" @click="emit('done')">Go to the league</button>
    </div>
  </LeagueDialog>
  <LeagueDialog v-else ref="frame" title="Invite">
    <p>Send this code to your friends. They enter it under “Join with a code”.</p>
    <CodeBox v-if="code" :code="code" />
    <FormAlert :message="error" />
    <p role="status" class="text-sm font-semibold empty:hidden">{{ message }}</p>
    <div class="border-t border-(--line) pt-4 flex flex-wrap items-center justify-between gap-3">
      <p class="text-sm text-(--muted) flex-1 basis-52">Did the code reach the wrong people? A new one stops the old one. Teams already in the league stay.</p>
      <button type="button" class="btn btn-ghost rounded-lg" :disabled="busy" @click="renew">New code</button>
    </div>
    <div class="flex justify-end mt-1"><button type="button" class="btn btn-ghost rounded-lg" @click="frame?.close()">Close</button></div>
  </LeagueDialog>
</template>
