<!-- The overview's pencil: change the team's name, or delete the team after typing its name. The server checks both again. -->
<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue';
import { renameTeamSchema, TEAM_NAME_MAX } from '@shared/userteams';
import FormAlert from '~/components/FormAlert.vue';
import FormField from '~/components/FormField.vue';
import { ApiError } from '~/composables/useApi';
import { useUserteamsStore } from '~/stores/userteams';
import type { GameStatus } from '~/types/api';
import { apiFieldErrors, focusFirstInvalid, zodFieldErrors, type FieldErrors } from '~/utils/form-errors';
import { isReadOnlyStatus, STATUS_LABEL } from '~/utils/game';

const props = defineProps<{ teamId: number; name: string; status: GameStatus | null; roundNumber: number | null }>();
const emit = defineEmits<{ renamed: [name: string]; deleted: [] }>();
const store = useUserteamsStore();

const dialog = useTemplateRef<HTMLDialogElement>('dialog');
const view = ref<'edit' | 'delete'>('edit');
const newName = ref('');
const confirm = ref('');
const errors = ref<FieldErrors>({});
const formError = ref('');
const busy = ref(false);

const locked = computed(() => isReadOnlyStatus(props.status));
const canDelete = computed(() => props.status === 'TRADES_OPEN');

function clearErrors() {
  errors.value = {};
  formError.value = '';
}

function open() {
  view.value = 'edit';
  newName.value = props.name;
  confirm.value = '';
  clearErrors();
  dialog.value?.showModal();
}
defineExpose({ open });

async function askDelete() {
  view.value = 'delete';
  clearErrors();
  await nextTick();
  document.getElementById('delete-confirm')?.focus();
}

async function fail(found: FieldErrors) {
  errors.value = found;
  await nextTick();
  focusFirstInvalid(dialog.value);
}

/** Runs one request with the buttons off; a field error goes to its field, any other above the form. */
async function send(request: () => Promise<void>): Promise<boolean> {
  clearErrors();
  busy.value = true;
  try {
    await request();
    dialog.value?.close();
    return true;
  } catch (err) {
    if (err instanceof ApiError && Object.keys(err.fields).length) await fail(apiFieldErrors(err.fields));
    else formError.value = err instanceof Error ? err.message : 'Something went wrong. Try again.';
    return false;
  } finally {
    busy.value = false;
  }
}

async function saveName() {
  const parsed = renameTeamSchema.safeParse({ name: newName.value });
  if (!parsed.success) return fail(zodFieldErrors(parsed.error));
  const name = parsed.data.name!;
  if (await send(() => store.rename(props.teamId, name))) emit('renamed', name);
}

async function deleteTeam() {
  const typed = confirm.value.trim();
  if (typed !== props.name) return fail({ confirm: 'The name does not match.' });
  if (await send(() => store.remove(props.teamId, typed))) emit('deleted');
}
</script>

<template>
  <dialog ref="dialog" aria-labelledby="edit-team-title" @click.self="dialog?.close()">
    <div v-if="view === 'edit'" class="slab p-6 grid gap-5 max-w-[460px] mx-auto">
      <h2 id="edit-team-title" class="display font-bold text-3xl leading-tight">Edit team</h2>
      <p v-if="locked && status" class="text-sm bg-(--panel-2) border-l-4 border-[#f2b53c] px-3 py-2">
        {{ STATUS_LABEL[status] }}: the team can't be changed now. You can change the name when the Turn is completed.
      </p>
      <FormAlert :message="formError" />
      <form class="grid gap-1.5" novalidate @submit.prevent="saveName">
        <FormField id="edit-team-name" v-slot="{ describedBy, invalid }" label="Team name" hint="3 to 24 characters. Shown in the public rankings." :error="errors.name">
          <input id="edit-team-name" v-model="newName" class="field" :maxlength="TEAM_NAME_MAX" autocomplete="off" :disabled="locked" :aria-describedby="describedBy" :aria-invalid="invalid" />
        </FormField>
        <div class="flex flex-wrap justify-end gap-3 mt-3">
          <button type="button" class="btn btn-ghost" @click="dialog?.close()">Close</button>
          <button type="submit" class="btn btn-orange" :disabled="locked || busy">{{ busy ? 'Saving…' : 'Save name' }}</button>
        </div>
      </form>
      <div class="border-t border-(--line) pt-4 flex flex-wrap items-center justify-between gap-3">
        <div class="min-w-0 flex-1 basis-52">
          <h3 class="font-semibold">Delete team</h3>
          <p id="delete-team-note" class="text-sm text-(--muted)">{{ canDelete ? 'Removes the team from the game.' : 'You can delete a team when trades are open.' }}</p>
        </div>
        <button type="button" class="btn btn-ghost" :disabled="!canDelete || busy" aria-describedby="delete-team-note" @click="askDelete">Delete team</button>
      </div>
    </div>

    <form v-else class="slab p-6 grid gap-4 max-w-[460px] mx-auto" novalidate @submit.prevent="deleteTeam">
      <h2 id="edit-team-title" class="display font-bold text-3xl leading-tight break-words">Delete {{ name }}?</h2>
      <p>The team leaves the rankings and all leagues, with its points. You can't bring it back.</p>
      <p class="text-(--muted)">You can create a new team in its place. It starts from 0 points{{ roundNumber === null ? '' : ` in Round ${roundNumber}` }}.</p>
      <FormAlert :message="formError" />
      <FormField id="delete-confirm" v-slot="{ describedBy, invalid }" :label="`Type ${name} to confirm`" :error="errors.confirm">
        <input id="delete-confirm" v-model="confirm" class="field" :maxlength="TEAM_NAME_MAX" autocomplete="off" :aria-describedby="describedBy" :aria-invalid="invalid" />
      </FormField>
      <div class="flex flex-wrap justify-end gap-3">
        <button type="button" class="btn btn-ghost" @click="dialog?.close()">Keep my team</button>
        <button type="submit" class="btn btn-danger" :disabled="busy">{{ busy ? 'Deleting…' : 'Delete team' }}</button>
      </div>
    </form>
  </dialog>
</template>
