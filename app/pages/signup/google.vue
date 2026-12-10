<script setup lang="ts">
import { onMounted, ref } from 'vue';
import type { GoogleCompleteInput, SignupInput } from '@shared/accounts';
import SignupWizard from '~/components/signup/SignupWizard.vue';
import { ApiError, useApi } from '~/composables/useApi';
import { useSeasonTeams } from '~/composables/usePublicData';
import { useSessionStore } from '~/stores/session';
import type { SessionUser } from '~/types/api';
import { clearDraft } from '~/utils/signup-draft';

definePageMeta({ layout: 'auth', authPanel: 'signup' });
useHead({ title: 'Finish your account' });

const api = useApi();
const session = useSessionStore();
const { teams, error: teamsError } = useSeasonTeams();
const pending = ref<{ email: string; firstName: string; lastName: string } | null>(null);
const expired = ref('');
const submitting = ref(false);
const serverError = ref<{ message: string; fields: Record<string, string[] | undefined> } | null>(null);

onMounted(async () => {
  try {
    pending.value = await api('/api/auth/google/pending');
  } catch (err) {
    expired.value = err instanceof Error ? err.message : 'Google sign-up expired. Start again.';
  }
});

async function onSubmit(payload: SignupInput | GoogleCompleteInput) {
  submitting.value = true;
  serverError.value = null;
  try {
    const res = await api<{ user: SessionUser }>('/api/auth/google/complete', { method: 'POST', body: { ...payload } });
    clearDraft('google');
    session.signedIn(res.user);
    await navigateTo('/welcome');
  } catch (err) {
    serverError.value =
      err instanceof ApiError ? { message: err.message, fields: err.fields } : { message: 'Something went wrong. Try again.', fields: {} };
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div v-if="expired" class="slab p-6 grid gap-4">
    <h1 class="display font-bold text-4xl leading-none">Start again</h1>
    <p>{{ expired }}</p>
    <NuxtLink to="/signup" class="btn btn-orange tag !min-h-12 text-xl">Back to sign-up</NuxtLink>
  </div>
  <SignupWizard
    v-else-if="pending"
    mode="google"
    :prefill="pending"
    :teams="teams"
    :teams-error="teamsError"
    :submitting="submitting"
    :server-error="serverError"
    @submit="onSubmit"
  />
  <p v-else class="text-(--muted)" role="status">Loading your Google details…</p>
</template>
