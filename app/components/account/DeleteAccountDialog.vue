<script setup lang="ts">
// "Delete my account" button and its confirm dialog: the password, or typing DELETE for Google-only accounts.
import { nextTick, ref, useTemplateRef } from 'vue';
import FormAlert from '../FormAlert.vue';
import FormField from '../FormField.vue';
import PasswordInput from '../PasswordInput.vue';
import { ApiError, apiRequest } from '~/composables/useApi';
import { apiFieldErrors, focusFirstInvalid, type FieldErrors } from '~/utils/form-errors';

const props = defineProps<{ hasPassword: boolean }>();
const emit = defineEmits<{ deleted: [] }>();

const dialog = useTemplateRef<HTMLDialogElement>('dialog');
const form = useTemplateRef<HTMLFormElement>('form');
const value = ref('');
const errors = ref<FieldErrors>({});
const formError = ref('');
const deleting = ref(false);

function open() {
  value.value = '';
  errors.value = {};
  formError.value = '';
  dialog.value?.showModal();
}

async function fail(found: FieldErrors) {
  errors.value = found;
  await nextTick();
  focusFirstInvalid(form.value);
}

async function onSubmit() {
  errors.value = {};
  formError.value = '';
  if (props.hasPassword && !value.value) return fail({ password: 'Enter your password.' });
  if (!props.hasPassword && value.value !== 'DELETE') return fail({ confirm: 'Type DELETE in capitals.' });
  deleting.value = true;
  try {
    await apiRequest('/api/account', { method: 'DELETE', body: props.hasPassword ? { password: value.value } : { confirm: value.value } });
    dialog.value?.close();
    emit('deleted');
  } catch (err) {
    if (err instanceof ApiError && Object.keys(err.fields).length) await fail(apiFieldErrors(err.fields));
    else formError.value = err instanceof Error ? err.message : 'Something went wrong. Try again.';
  } finally {
    deleting.value = false;
  }
}
</script>

<template>
  <button type="button" class="btn btn-ghost" @click="open">Delete my account</button>
  <dialog ref="dialog" aria-labelledby="delete-title">
    <form ref="form" class="slab p-6 grid gap-4 max-w-[460px] mx-auto" novalidate @submit.prevent="onSubmit">
      <h2 id="delete-title" class="display font-bold text-3xl">Delete your account?</h2>
      <p>This cannot be undone. Your profile and teams are removed.</p>
      <FormAlert :message="formError" />
      <PasswordInput v-if="hasPassword" id="password" v-model="value" label="Your password" autocomplete="current-password" :error="errors.password" />
      <FormField v-else id="confirm" v-slot="{ describedBy, invalid }" label="Type DELETE to confirm" :error="errors.confirm">
        <input id="confirm" v-model="value" class="field" autocomplete="off" maxlength="20" :aria-describedby="describedBy" :aria-invalid="invalid" />
      </FormField>
      <div class="flex flex-wrap justify-end gap-3">
        <button type="button" class="btn btn-ghost" @click="dialog?.close()">Keep my account</button>
        <button type="submit" class="btn btn-danger" :disabled="deleting">{{ deleting ? 'Deleting…' : 'Delete account' }}</button>
      </div>
    </form>
  </dialog>
</template>
