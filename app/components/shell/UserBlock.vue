<!-- Bottom of the sidebar and the drawer: the signed-in player (Account, Sign out) or Sign in / Create account. -->
<script setup lang="ts">
import NavIcon from './NavIcon.vue';
import type { SessionUser } from '~/types/api';
import { initials } from '~/utils/nav';

defineProps<{ user: SessionUser | null; checked: boolean }>();
const emit = defineEmits<{ signOut: [] }>();
</script>

<template>
  <div class="border-t border-(--line) min-h-[4.25rem]">
    <div v-if="checked && user" class="flex items-center gap-3 px-4 py-3">
      <span class="w-10 h-10 rounded-full bg-(--orange) text-(--on-orange) grid place-items-center display font-extrabold shrink-0" aria-hidden="true">{{ initials(user.name) }}</span>
      <NuxtLink to="/account" class="min-w-0 flex-1 hover:text-(--orange)" :aria-label="`${user.name}, my account`">
        <span class="block font-semibold truncate">{{ user.name }}</span>
        <span class="block text-xs text-(--muted)">My account</span>
      </NuxtLink>
      <button type="button" class="w-11 h-11 grid place-items-center text-(--muted) hover:text-(--text) cursor-pointer" aria-label="Sign out" @click="emit('signOut')">
        <NavIcon name="signOut" />
      </button>
    </div>
    <div v-else-if="checked" class="grid grid-cols-2 gap-2 px-4 py-3">
      <NuxtLink to="/login" class="btn btn-ghost">Sign in</NuxtLink>
      <NuxtLink to="/signup" class="btn btn-orange">Create account</NuxtLink>
    </div>
  </div>
</template>
