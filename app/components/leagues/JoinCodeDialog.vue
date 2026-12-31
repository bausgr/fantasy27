<!-- Join a private league with its code. A wrong code keeps the dialog open, with the message at the field. -->
<script setup lang="ts">
import { nextTick, ref, useTemplateRef } from 'vue';
import { normalizeCode } from '@shared/leagues';
import FormField from '~/components/FormField.vue';
import { ApiError, apiRequest } from '~/composables/useApi';
import { focusFirstInvalid } from '~/utils/form-errors';
import { messageOf } from '~/utils/leagues';
import LeagueDialog from './LeagueDialog.vue';

const props = defineProps<{ teamId: number; teamName: string }>();
const emit = defineEmits<{ joined: [leagueId: number] }>();
const WRONG = 'No league has this code. Check it with the person who sent it.';

const frame = useTemplateRef<InstanceType<typeof LeagueDialog>>('frame');
const code = ref('');
const error = ref('');
const busy = ref(false);

function open() {
  code.value = error.value = '';
  frame.value?.open();
}
defineExpose({ open });

async function fail(message: string) {
  error.value = message;
  await nextTick();
  focusFirstInvalid(frame.value?.root);
}

async function join() {
  if (!code.value.trim()) return fail('Enter the code.');
  if (!normalizeCode(code.value)) return fail(WRONG);
  error.value = '';
  busy.value = true;
  try {
    const { id } = await apiRequest<{ id: number }>('/api/leagues/join', { method: 'POST', body: { teamId: props.teamId, code: code.value } });
    frame.value?.close();
    emit('joined', id);
  } catch (err) {
    await fail(err instanceof ApiError && err.status === 404 && err.message === 'No league found.' ? WRONG : messageOf(err));
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <LeagueDialog ref="frame" title="Join with a code">
    <p class="text-(--muted)">You join with <b class="text-(--text)">{{ teamName }}</b>. One of your teams can be in each league.</p>
    <form class="grid gap-4" novalidate @submit.prevent="join">
      <FormField id="league-code" v-slot="{ describedBy, invalid }" label="League code" :error="error">
        <input
          id="league-code"
          v-model="code"
          class="field rounded-lg !text-xl display font-bold uppercase tracking-widest"
          placeholder="XXXXX-XXXXX"
          maxlength="20"
          autocomplete="off"
          autocapitalize="characters"
          spellcheck="false"
          :aria-describedby="describedBy"
          :aria-invalid="invalid"
        />
      </FormField>
      <div class="flex flex-wrap justify-end gap-3 mt-1">
        <button type="button" class="btn btn-ghost rounded-lg" @click="frame?.close()">Cancel</button>
        <button type="submit" class="btn btn-orange rounded-lg" :disabled="busy">{{ busy ? 'Joining…' : 'Join league' }}</button>
      </div>
    </form>
  </LeagueDialog>
</template>
