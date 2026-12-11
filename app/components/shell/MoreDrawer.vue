<!-- The phone menu: a modal <dialog> (focus stays inside), closed by Esc, the close button or a backdrop click. -->
<script setup lang="ts">
import { nextTick, onMounted, useTemplateRef, watch } from 'vue';
import AppLogo from '../AppLogo.vue';
import MainNav from './MainNav.vue';
import NavIcon from './NavIcon.vue';
import UserBlock from './UserBlock.vue';
import type { SessionUser } from '~/types/api';

const open = defineModel<boolean>('open', { required: true });
defineProps<{ current: string; user: SessionUser | null; checked: boolean }>();
const emit = defineEmits<{ signOut: [] }>();
const dialog = useTemplateRef<HTMLDialogElement>('dialog');

function sync(value: boolean) {
  const el = dialog.value;
  if (!el) return;
  if (value && !el.open) {
    el.showModal();
    void nextTick(() => el.querySelector<HTMLElement>('[data-close]')?.focus());
  } else if (!value && el.open) {
    el.close();
  }
}
watch(open, sync);
onMounted(() => sync(open.value));

/** A click on the dialog element itself (not its panel) is a click on the backdrop. */
function onClick(event: MouseEvent) {
  if (event.target === dialog.value) open.value = false;
}
</script>

<template>
  <dialog id="more-menu" ref="dialog" class="drawer" aria-label="Menu" @close="open = false" @click="onClick">
    <div class="h-full flex flex-col bg-(--ink) border-l border-(--line)">
      <div class="h-16 flex items-center justify-between px-4 border-b border-(--line)">
        <AppLogo />
        <button type="button" data-close class="w-11 h-11 grid place-items-center text-(--muted) hover:text-(--text) cursor-pointer" aria-label="Close menu" @click="open = false">
          <NavIcon name="close" />
        </button>
      </div>
      <nav aria-label="Main" class="flex-1 overflow-y-auto py-3">
        <MainNav :current="current" :signed-in="!!user" />
      </nav>
      <UserBlock :user="user" :checked="checked" @sign-out="emit('signOut')" />
    </div>
  </dialog>
</template>
