<script setup lang="ts">
// My team: opens the first team (its overview, or the roster while it was never saved), or Create team when there is none yet.
import { onMounted } from 'vue';
import FormAlert from '~/components/FormAlert.vue';
import { useUserteamsStore } from '~/stores/userteams';
import { teamPath } from '~/utils/team';

definePageMeta({ layout: 'app', middleware: 'signed-in' });
useHead({ title: 'My team' });

const store = useUserteamsStore();
onMounted(async () => {
  const list = await store.load(true);
  if (!list) return;
  const first = list.items[0];
  await navigateTo(first ? teamPath(first) : '/create-team', { replace: true });
});
</script>

<template>
  <div class="mx-auto max-w-[900px] px-4 md:px-6 py-10">
    <h1 class="display font-bold text-4xl mb-4">My team</h1>
    <FormAlert v-if="store.error" :message="store.error" />
    <p v-else class="text-(--muted)" role="status">Opening your team…</p>
  </div>
</template>
