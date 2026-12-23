<script setup lang="ts">
import { onMounted, ref } from 'vue';
import DeleteAccountDialog from '~/components/account/DeleteAccountDialog.vue';
import PasswordForm from '~/components/account/PasswordForm.vue';
import ProfileForm from '~/components/account/ProfileForm.vue';
import { useApi } from '~/composables/useApi';
import { useGoogleSignIn, useSeasonTeams } from '~/composables/usePublicData';
import { useSessionStore } from '~/stores/session';
import type { AccountView } from '~/types/api';
import { NAME_SHOWN_NOTE } from '~/utils/privacy-notes';

definePageMeta({ middleware: 'signed-in' });
useHead({ title: 'My account' });

const api = useApi();
const route = useRoute();
const session = useSessionStore();
const googleEnabled = useGoogleSignIn();
const { teams } = useSeasonTeams();
const account = ref<AccountView | null>(null);
const loadError = ref('');
const optInStatus = ref('');
const optInSaving = ref(false);
const googleStatus = ref('');
const linking = ref(false);
/** Answers of the server after "Link Google" (`/account?google=…`). */
const LINK_RESULTS: Record<string, string> = {
  linked: 'Google linked.',
  email: 'Not linked: that Google account has a different email.',
  taken: 'Not linked: that Google account is already linked to an account.',
  failed: 'Not linked. Try again.',
};

onMounted(async () => {
  try {
    account.value = await api<AccountView>('/api/account');
    const result = String(route.query.google ?? '');
    // After a later unlink and a reload the address still says "linked".
    if (result !== 'linked' || account.value.google) googleStatus.value = LINK_RESULTS[result] ?? '';
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : 'Your account could not be loaded.';
  }
});

function updated(next: AccountView) {
  account.value = next;
  if (session.user) session.user.name = [next.firstName, next.lastName].filter(Boolean).join(' ');
}

const SWITCH_NAME = { marketingOptIn: 'Prize news and offers', roundReminders: 'Round reminders' } as const;

/** Both e-mail switches save as soon as they change. */
async function toggle(field: keyof typeof SWITCH_NAME, event: Event) {
  if (!account.value) return;
  const input = event.target as HTMLInputElement;
  const wanted = input.checked;
  optInSaving.value = true;
  optInStatus.value = '';
  try {
    updated(await api<AccountView>('/api/account', { method: 'PATCH', body: { [field]: wanted } }));
    optInStatus.value = `${SWITCH_NAME[field]} ${wanted ? 'on' : 'off'}.`;
  } catch (err) {
    input.checked = !wanted;
    optInStatus.value = err instanceof Error ? err.message : 'Not saved. Try again.';
  } finally {
    optInSaving.value = false;
  }
}

async function linkGoogle() {
  googleStatus.value = '';
  linking.value = true;
  try {
    const { url } = await api<{ url: string }>('/api/auth/google/link', { method: 'POST' });
    await navigateTo(url, { external: true });
  } catch (err) {
    googleStatus.value = err instanceof Error ? err.message : 'Not linked. Try again.';
    linking.value = false;
  }
}

async function unlinkGoogle() {
  googleStatus.value = '';
  try {
    updated(await api<AccountView>('/api/account/google', { method: 'DELETE' }));
    googleStatus.value = 'Google unlinked.';
  } catch (err) {
    googleStatus.value = err instanceof Error ? err.message : 'Not unlinked. Try again.';
  }
}

async function onDeleted() {
  session.clear();
  await navigateTo({ path: '/login', query: { deleted: '1' } });
}
</script>

<template>
  <div class="mx-auto max-w-[900px] px-4 md:px-6 py-8 grid gap-6">
    <h1 class="display font-bold text-4xl md:text-5xl">My account</h1>
    <FormAlert :message="loadError" />
    <p v-if="!account && !loadError" role="status" class="text-(--muted)">Loading your account…</p>
    <template v-if="account">
      <section aria-labelledby="profile-title" class="slab p-5 sm:p-6">
        <h2 id="profile-title" class="display font-bold text-2xl mb-2">Profile</h2>
        <p class="text-sm text-(--muted) mb-4">{{ NAME_SHOWN_NOTE }}</p>
        <ProfileForm :account="account" :teams="teams" @saved="updated" />
      </section>

      <section aria-labelledby="mail-title" class="slab p-5 sm:p-6">
        <h2 id="mail-title" class="display font-bold text-2xl mb-4">E-mail notifications</h2>
        <div class="grid gap-1 divide-y divide-(--line)">
          <label class="flex items-center justify-between gap-4 cursor-pointer min-h-14 py-2">
            <span>
              <span class="block font-semibold">Email me before each Round's deadline</span>
              <span id="rem-hint" class="block text-sm text-(--muted)">One reminder 24 hours before the Round's first game, while you have a saved team.</span>
            </span>
            <input
              type="checkbox"
              role="switch"
              class="switch"
              aria-describedby="rem-hint"
              :checked="account.roundReminders"
              :disabled="optInSaving"
              @change="toggle('roundReminders', $event)"
            />
          </label>
          <label class="flex items-center justify-between gap-4 cursor-pointer min-h-14 py-2">
            <span class="block font-semibold">Prize news and offers</span>
            <input type="checkbox" role="switch" class="switch" :checked="account.marketingOptIn" :disabled="optInSaving" @change="toggle('marketingOptIn', $event)" />
          </label>
        </div>
        <p class="text-sm text-(--muted) mt-2">Saved as soon as you switch them. Account emails (like password resets) are always sent.</p>
        <p role="status" class="text-sm font-semibold mt-2 empty:hidden">{{ optInStatus }}</p>
      </section>

      <section aria-labelledby="password-title" class="slab p-5 sm:p-6">
        <h2 id="password-title" class="display font-bold text-2xl mb-4">{{ account.hasPassword ? 'Change password' : 'Set a password' }}</h2>
        <p v-if="!account.hasPassword" class="text-(--muted) mb-4">You sign in with Google. Set a password to also sign in with your email.</p>
        <PasswordForm :has-password="account.hasPassword" @saved="updated" />
      </section>

      <section v-if="account.google || googleEnabled" aria-labelledby="google-title" class="slab p-5 sm:p-6">
        <h2 id="google-title" class="display font-bold text-2xl mb-4">Google sign-in</h2>
        <template v-if="account.google">
          <div class="flex flex-wrap items-center justify-between gap-4">
            <p class="flex items-center gap-3"><GoogleIcon /><span>Linked to <strong>{{ account.google.email }}</strong></span></p>
            <button
              type="button"
              class="btn btn-ghost"
              :disabled="!account.hasPassword"
              :aria-describedby="account.hasPassword ? undefined : 'unlink-why'"
              @click="unlinkGoogle"
            >
              Unlink Google
            </button>
          </div>
          <p v-if="!account.hasPassword" id="unlink-why" class="text-sm text-(--muted) mt-3">Set a password first, so you can still sign in.</p>
        </template>
        <p v-else-if="account.role === 'ADMIN'" class="text-(--muted)">Admin accounts sign in with their password, not Google.</p>
        <div v-else class="flex flex-wrap items-center justify-between gap-4">
          <p class="text-(--muted)">Not linked. Use the Google account for <strong class="text-(--text) break-words">{{ account.email }}</strong>.</p>
          <button type="button" class="btn btn-ghost" :disabled="linking" @click="linkGoogle">{{ linking ? 'Opening Google…' : 'Link Google' }}</button>
        </div>
        <p role="status" class="text-sm font-semibold mt-3 empty:hidden">{{ googleStatus }}</p>
      </section>

      <section aria-labelledby="delete-section-title" class="slab p-5 sm:p-6">
        <h2 id="delete-section-title" class="display font-bold text-2xl mb-4">Delete account</h2>
        <template v-if="account.role === 'ADMIN'">
          <p class="text-(--muted)">Admin accounts are deleted in the admin panel.</p>
        </template>
        <template v-else>
          <p class="text-(--muted) mb-4">Removes your account, profile and teams for good.</p>
          <DeleteAccountDialog :has-password="account.hasPassword" @deleted="onDeleted" />
        </template>
      </section>
    </template>
  </div>
</template>
