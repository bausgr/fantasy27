<script setup lang="ts">
// Reset link (BASE_URL/reset-password?token=…): set a new password, which ends every other session and signs in.
import { onMounted, ref } from 'vue';
import { tokenSchema } from '@shared/accounts';
import SetPasswordForm from '~/components/SetPasswordForm.vue';
import { useSessionStore } from '~/stores/session';
import type { SessionUser } from '~/types/api';

definePageMeta({ layout: 'auth', authPanel: 'recover' });
useHead({ title: 'Set a new password' });

const route = useRoute();
const router = useRouter();
const session = useSessionStore();

const token = ref('');
const expired = ref(false);

onMounted(async () => {
  const parsed = tokenSchema.safeParse({ token: route.query.token });
  // Keep the token in memory only.
  await router.replace({ query: {} });
  if (parsed.success) token.value = parsed.data.token;
  else expired.value = true;
});

async function onSaved(user: SessionUser) {
  session.signedIn(user);
  await navigateTo({ path: '/welcome', query: { from: 'reset' } });
}
</script>

<template>
  <div v-if="expired" class="slab p-6 grid gap-4">
    <h1 class="display font-bold text-4xl leading-none">This link no longer works</h1>
    <p>Reset links work once, for 1 hour. Ask for a new one.</p>
    <NuxtLink to="/forgot-password" class="btn btn-orange tag !min-h-12 text-xl">Send a new link</NuxtLink>
  </div>
  <div v-else>
    <h1 id="reset-title" class="display font-bold text-4xl md:text-5xl leading-none">Set a new password</h1>
    <p class="text-(--muted) mt-2 mb-6">You'll be signed out on your other devices.</p>
    <SetPasswordForm :token="token" labelledby="reset-title" @saved="onSaved" @expired="expired = true" />
  </div>
</template>
