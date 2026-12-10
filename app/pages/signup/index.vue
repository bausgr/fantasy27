<script setup lang="ts">
import { ref } from 'vue';
import type { GoogleCompleteInput, SignupInput } from '@shared/accounts';
import SignupWizard from '~/components/signup/SignupWizard.vue';
import { ApiError, useApi } from '~/composables/useApi';
import { useGoogleSignIn, useSeasonTeams } from '~/composables/usePublicData';
import { clearDraft } from '~/utils/signup-draft';

definePageMeta({ layout: 'auth', authPanel: 'signup', middleware: 'guest' });
useHead({ title: 'Create account' });

const api = useApi();
const googleEnabled = useGoogleSignIn();
const { teams, error: teamsError } = useSeasonTeams();
const submitting = ref(false);
const serverError = ref<{ message: string; fields: Record<string, string[] | undefined> } | null>(null);
/** The address the verification link went to (shows the "check your email" screen). */
const sentTo = ref('');
const resent = ref('');

async function onSubmit(payload: SignupInput | GoogleCompleteInput) {
  const body = payload as SignupInput;
  submitting.value = true;
  serverError.value = null;
  try {
    await api('/api/auth/signup', { method: 'POST', body: { ...body } });
    clearDraft('email');
    sentTo.value = body.email;
  } catch (err) {
    serverError.value =
      err instanceof ApiError ? { message: err.message, fields: err.fields } : { message: 'Something went wrong. Try again.', fields: {} };
  } finally {
    submitting.value = false;
  }
}

async function resend() {
  resent.value = '';
  try {
    await api('/api/auth/resend-verification', { method: 'POST', body: { email: sentTo.value } });
    resent.value = 'Verification email sent again.';
  } catch (err) {
    resent.value = err instanceof Error ? err.message : 'Something went wrong. Try again.';
  }
}
</script>

<template>
  <div v-if="sentTo" class="slab p-6 grid gap-4">
    <span class="w-14 h-14 grid place-items-center bg-(--orange) text-(--on-orange)" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16v12H4zM4 7l8 6 8-6" /></svg>
    </span>
    <h1 class="display font-bold text-4xl leading-none">Check your email</h1>
    <p>We sent a verification link to <strong>{{ sentTo }}</strong>. Open it within 24 hours to activate your account. You can sign in after that.</p>
    <p class="text-sm text-(--muted)">
      No email after a few minutes? Check your spam folder or
      <button type="button" class="underline underline-offset-4 cursor-pointer" @click="resend">send it again</button>.
    </p>
    <p role="status" class="text-sm font-semibold empty:hidden">{{ resent }}</p>
    <NuxtLink to="/login" class="btn btn-orange tag !min-h-12 text-xl">Back to sign in</NuxtLink>
  </div>
  <ClientOnly v-else>
    <SignupWizard
      mode="email"
      :teams="teams"
      :teams-error="teamsError"
      :google-enabled="googleEnabled"
      :submitting="submitting"
      :server-error="serverError"
      @submit="onSubmit"
    />
    <template #fallback>
      <p class="text-(--muted)" role="status">Loading the sign-up form…</p>
    </template>
  </ClientOnly>
</template>
