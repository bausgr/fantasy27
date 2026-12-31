<!-- The owner's Manage and a member's Options: a button that opens a short list of buttons. Esc and leaving it close it. -->
<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue';
import LeagueIcon, { type LeagueIconName } from './LeagueIcon.vue';

export type LeagueAction = 'settings' | 'people' | 'leave' | 'delete';
const props = defineProps<{ owner: boolean }>();
const emit = defineEmits<{ choose: [action: LeagueAction] }>();
const LEAVE = { action: 'leave', icon: 'leave', text: 'Leave league' } as const;
const items = computed<readonly { action: LeagueAction; icon: LeagueIconName; text: string }[]>(() =>
  props.owner
    ? [{ action: 'settings', icon: 'gear', text: 'Settings' }, { action: 'people', icon: 'minus', text: 'Remove participants' }, LEAVE, { action: 'delete', icon: 'bin', text: 'Delete league' }]
    : [LEAVE],
);

const id = useId();
const open = ref(false);
const root = useTemplateRef<HTMLDivElement>('root');
const button = useTemplateRef<HTMLButtonElement>('button');

async function toggle() {
  open.value = !open.value;
  if (!open.value) return;
  await nextTick();
  root.value?.querySelector<HTMLElement>('.menu button')?.focus();
}
/** The focus goes back to the button first: the dialog returns it there when it closes. */
function close() {
  if (!open.value) return;
  button.value?.focus();
  open.value = false;
}
function choose(action: LeagueAction) {
  close();
  emit('choose', action);
}
function onFocusOut(e: FocusEvent) {
  if (!root.value?.contains(e.relatedTarget as Node | null)) open.value = false;
}
</script>

<template>
  <!-- mousedown.prevent on the button: Safari doesn't focus a clicked button, so the click would close the menu and open it again. -->
  <div ref="root" class="relative" @keydown.esc="close" @focusout="onFocusOut">
    <button ref="button" type="button" class="btn btn-ghost rounded-lg max-sm:!px-3" :aria-expanded="open" :aria-controls="open ? id : undefined" :aria-label="owner ? 'Manage league' : 'League options'" @mousedown.prevent @click="toggle">
      <LeagueIcon name="gear" /><span class="max-sm:hidden">{{ owner ? 'Manage' : 'Options' }}</span>
    </button>
    <div v-if="open" :id="id" class="menu">
      <button v-for="i in items" :key="i.action" type="button" :class="{ 'text-(--bad)': i.action === 'delete' }" @mousedown.prevent @click="choose(i.action)">
        <LeagueIcon :name="i.icon" />{{ i.text }}
      </button>
    </div>
  </div>
</template>
