<!-- The owner's settings: name, most teams, and the first Round until the league starts. Only what changed is sent. -->
<script setup lang="ts">
import { nextTick, ref, useTemplateRef } from 'vue';
import { LEAGUE_NAME_MAX, updateLeagueSchema, type LeagueView } from '@shared/leagues';
import FormAlert from '~/components/FormAlert.vue';
import FormField from '~/components/FormField.vue';
import { ApiError, apiRequest } from '~/composables/useApi';
import { apiFieldErrors, focusFirstInvalid, zodFieldErrors, type FieldErrors } from '~/utils/form-errors';
import { messageOf, parseMaxTeams } from '~/utils/leagues';
import LeagueDialog from './LeagueDialog.vue';

const props = defineProps<{ league: LeagueView }>();
const emit = defineEmits<{ saved: [] }>();
const frame = useTemplateRef<InstanceType<typeof LeagueDialog>>('frame');
const name = ref('');
const max = ref('');
const firstRound = ref(0);
const rounds = ref<number[]>([]);
const errors = ref<FieldErrors>({});
const formError = ref('');
const busy = ref(false);

async function open() {
  const l = props.league;
  name.value = l.name;
  max.value = l.maxTeams === null ? '' : String(l.maxTeams);
  firstRound.value = l.firstRound;
  rounds.value = [l.firstRound];
  errors.value = {};
  formError.value = '';
  frame.value?.open();
  if (l.started) return;
  try {
    const found = (await apiRequest<{ rounds: number[] }>('/api/leagues/options')).rounds;
    rounds.value = [...new Set([l.firstRound, ...found])].sort((a, b) => a - b);
  } catch (err) {
    formError.value = messageOf(err);
  }
}
defineExpose({ open });

async function fail(found: FieldErrors) {
  errors.value = found;
  await nextTick();
  focusFirstInvalid(frame.value?.root);
}

async function save() {
  errors.value = {};
  formError.value = '';
  const l = props.league;
  const maxTeams = parseMaxTeams(max.value);
  const changes = {
    ...(name.value.trim() !== l.name && { name: name.value }),
    ...(maxTeams !== l.maxTeams && { maxTeams }),
    ...(firstRound.value !== l.firstRound && { firstRound: firstRound.value }),
  };
  if (Object.keys(changes).length === 0) return frame.value?.close();
  const parsed = updateLeagueSchema.safeParse(changes);
  if (!parsed.success) return fail(zodFieldErrors(parsed.error));
  busy.value = true;
  try {
    await apiRequest(`/api/leagues/${l.id}`, { method: 'PATCH', body: parsed.data });
    frame.value?.close();
    emit('saved');
  } catch (err) {
    if (err instanceof ApiError && Object.keys(err.fields).length) await fail(apiFieldErrors(err.fields));
    else formError.value = messageOf(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <LeagueDialog ref="frame" title="Settings">
    <FormAlert :message="formError" />
    <form class="grid gap-4" novalidate @submit.prevent="save">
      <FormField id="set-name" v-slot="{ describedBy, invalid }" label="League name" :error="errors.name">
        <input id="set-name" v-model="name" class="field rounded-lg" :maxlength="LEAGUE_NAME_MAX" autocomplete="off" :aria-describedby="describedBy" :aria-invalid="invalid" />
      </FormField>
      <div class="grid grid-cols-2 gap-4 items-start">
        <FormField id="set-max" v-slot="{ describedBy, invalid }" label="Most teams" hint="Leave empty for no limit." :error="errors.maxTeams">
          <input id="set-max" v-model="max" class="field rounded-lg" inputmode="numeric" placeholder="No limit" autocomplete="off" :aria-describedby="describedBy" :aria-invalid="invalid" />
        </FormField>
        <FormField id="set-round" v-slot="{ describedBy, invalid }" label="First Round" :hint="league.started ? 'The league has started.' : 'Until the league starts.'" :error="errors.firstRound">
          <select id="set-round" v-model="firstRound" class="field rounded-lg" :disabled="league.started" :aria-describedby="describedBy" :aria-invalid="invalid">
            <option v-for="r in rounds" :key="r" :value="r">Round {{ r }}</option>
          </select>
        </FormField>
      </div>
      <p class="text-sm text-(--muted) border-t border-(--line) pt-3">Private or public can't be changed.</p>
      <div class="flex flex-wrap justify-end gap-3">
        <button type="button" class="btn btn-ghost rounded-lg" @click="frame?.close()">Cancel</button>
        <button type="submit" class="btn btn-orange rounded-lg" :disabled="busy">{{ busy ? 'Saving…' : 'Save' }}</button>
      </div>
    </form>
  </LeagueDialog>
</template>
