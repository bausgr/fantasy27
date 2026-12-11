<script setup lang="ts">
// The Contact form. Visitors give a name and email; a signed-in player's are prefilled, locked and taken from the
// account by the server. `leaveEmpty` is a honeypot: inert and off-screen for people, filled in by bots.
import { computed, nextTick, reactive, ref, useTemplateRef } from 'vue';
import { CONTACT_TOPICS, contactMessageFields, contactVisitorFields, MESSAGE_MAX, MESSAGE_MIN } from '@shared/contact';
import FormAlert from './FormAlert.vue';
import FormField from './FormField.vue';
import StatusNote from './StatusNote.vue';
import { ApiError, apiRequest } from '~/composables/useApi';
import type { SessionUser } from '~/types/api';
import { apiFieldErrors, errorSummary, focusFirstInvalid, zodFieldErrors, type FieldErrors } from '~/utils/form-errors';

const props = defineProps<{ user: SessionUser | null }>();

const form = useTemplateRef<HTMLFormElement>('form');
const values = reactive({ name: '', email: '', topic: '', message: '', leaveEmpty: '' });
const errors = ref<FieldErrors>({});
const formError = ref('');
const sent = ref('');
const sending = ref(false);
const shownName = computed(() => (props.user ? props.user.name : values.name));
const shownEmail = computed(() => (props.user ? props.user.email : values.email));

async function fail(found: FieldErrors, message?: string) {
  errors.value = found;
  formError.value = message ?? errorSummary(found);
  await nextTick();
  focusFirstInvalid(form.value);
}

async function onSubmit() {
  errors.value = {};
  formError.value = '';
  sent.value = '';
  const parsed = props.user ? contactMessageFields.safeParse(values) : contactVisitorFields.safeParse(values);
  if (!parsed.success) return fail(zodFieldErrors(parsed.error));
  sending.value = true;
  try {
    await apiRequest('/api/public/contact', { method: 'POST', body: { ...parsed.data, leaveEmpty: values.leaveEmpty } });
    sent.value = 'Message sent. We will reply to your email address.';
    Object.assign(values, { topic: '', message: '' });
  } catch (err) {
    if (err instanceof ApiError && Object.keys(err.fields).length) await fail(apiFieldErrors(err.fields));
    else formError.value = err instanceof Error ? err.message : 'Something went wrong. Try again.';
  } finally {
    sending.value = false;
  }
}
</script>

<template>
  <form ref="form" class="relative grid gap-4" novalidate aria-labelledby="contact-title" @submit.prevent="onSubmit">
    <StatusNote tone="good">{{ sent }}</StatusNote>
    <FormAlert :message="formError" />
    <div class="grid sm:grid-cols-2 gap-4">
      <FormField id="contact-name" v-slot="{ describedBy, invalid }" label="Name" :error="errors.name" :hint="user ? 'From your account.' : undefined">
        <input
          id="contact-name"
          :value="shownName"
          class="field"
          autocomplete="name"
          maxlength="80"
          :readonly="!!user"
          :aria-describedby="describedBy"
          :aria-invalid="invalid"
          @input="values.name = ($event.target as HTMLInputElement).value"
        />
      </FormField>
      <FormField id="contact-email" v-slot="{ describedBy, invalid }" label="Email" :error="errors.email" :hint="user ? 'We reply to your account email.' : undefined">
        <input
          id="contact-email"
          :value="shownEmail"
          type="email"
          class="field"
          autocomplete="email"
          maxlength="254"
          :readonly="!!user"
          :aria-describedby="describedBy"
          :aria-invalid="invalid"
          @input="values.email = ($event.target as HTMLInputElement).value"
        />
      </FormField>
    </div>
    <FormField id="contact-topic" v-slot="{ describedBy, invalid }" label="Topic" :error="errors.topic">
      <select id="contact-topic" v-model="values.topic" class="field" :aria-describedby="describedBy" :aria-invalid="invalid">
        <option value="">Choose a topic</option>
        <option v-for="t in CONTACT_TOPICS" :key="t.value" :value="t.value">{{ t.label }}</option>
      </select>
    </FormField>
    <FormField id="contact-message" v-slot="{ describedBy, invalid }" label="Message" :hint="`At least ${MESSAGE_MIN} characters.`" :error="errors.message">
      <textarea
        id="contact-message"
        v-model="values.message"
        rows="6"
        class="field !py-2"
        :maxlength="MESSAGE_MAX"
        :aria-describedby="describedBy"
        :aria-invalid="invalid"
      ></textarea>
    </FormField>
    <!-- Honeypot: off-screen and inert (no focus, hidden from screen readers). -->
    <div class="absolute -left-[9999px] w-px h-px overflow-hidden" inert>
      <label for="contact-leave-empty">Leave this field empty</label>
      <input id="contact-leave-empty" v-model="values.leaveEmpty" type="text" name="leave_empty" tabindex="-1" autocomplete="off" />
    </div>
    <button class="btn btn-orange tag !min-h-12 text-xl" type="submit" :disabled="sending">{{ sending ? 'Sending…' : 'Send message' }}</button>
  </form>
</template>
