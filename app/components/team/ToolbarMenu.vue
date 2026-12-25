<!--
  A menu in the court's toolbar (captain, formation): a button and a list that floats over the court, so opening it
  moves nothing. A select-only combobox: the focus stays on the button; arrows, Home, End, Enter, Space and Esc work.
-->
<script setup lang="ts">
import { computed, ref, useId } from 'vue';

export interface ToolbarMenuItem {
  value: string;
  label: string;
  /** Shown in the accent colour before the label (a player's position). */
  prefix?: string;
  /** Can't be chosen now: dimmed, and the keys pass over it. */
  disabled?: boolean;
}
const props = defineProps<{
  label: string;
  title: string;
  items: readonly ToolbarMenuItem[];
  /** The chosen item's value ('' for none). */
  value: string;
  /** What the button shows; the chosen item's label when left out. */
  text?: string;
  disabled?: boolean;
  /** A wider list, for names. */
  wide?: boolean;
}>();
const emit = defineEmits<{ change: [value: string] }>();
const current = computed(() => props.items.find((i) => i.value === props.value)?.label ?? '');

const id = useId();
const button = ref<HTMLButtonElement | null>(null);
const open = ref(false);
const active = ref(0);

function show() {
  active.value = Math.max(0, props.items.findIndex((i) => i.value === props.value));
  open.value = true;
  // Safari doesn't focus a clicked button; the keys and closing on blur need it.
  button.value?.focus();
}
function choose(item: ToolbarMenuItem | undefined) {
  if (item?.disabled) return;
  open.value = false;
  if (item && item.value !== props.value) emit('change', item.value);
}
/** The first item that can be chosen from `start` on, going `step` at a time; none: stays where it is. */
function go(start: number, step: 1 | -1) {
  for (let i = start; i >= 0 && i < props.items.length; i += step) {
    if (!props.items[i]!.disabled) {
      active.value = i;
      return;
    }
  }
}
function onKey(e: KeyboardEvent) {
  const last = props.items.length - 1;
  if (!open.value) {
    if (!['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) return;
    e.preventDefault();
    show();
    return;
  }
  if (e.key === 'ArrowDown') go(active.value + 1, 1);
  else if (e.key === 'ArrowUp') go(active.value - 1, -1);
  else if (e.key === 'Home') go(0, 1);
  else if (e.key === 'End') go(last, -1);
  else if (e.key === 'Enter' || e.key === ' ') choose(props.items[active.value]);
  else if (e.key === 'Escape') open.value = false;
  else return;
  e.preventDefault();
}
</script>

<template>
  <div class="relative w-14">
    <button
      ref="button"
      type="button"
      role="combobox"
      class="chip rounded-r-[10px] w-14 !min-h-14 disabled:opacity-50 disabled:cursor-not-allowed"
      :aria-label="label"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :aria-controls="open ? `${id}-list` : undefined"
      :aria-activedescendant="open ? `${id}-${active}` : undefined"
      :disabled="disabled"
      :title="title"
      @click="open ? (open = false) : show()"
      @keydown="onKey"
      @blur="open = false"
    >
      <template v-if="text"><span aria-hidden="true">{{ text }}</span><span class="sr-only">{{ current || 'none' }}</span></template>
      <template v-else>{{ current }}</template>
    </button>
    <!-- mousedown.prevent keeps the focus on the button, so a click on an option isn't a blur first. -->
    <ul
      v-if="open"
      :id="`${id}-list`"
      role="listbox"
      :aria-label="label"
      class="absolute z-10 left-0 top-full mt-1 sm:left-full sm:top-0 sm:mt-0 sm:ml-2 bg-(--panel) border border-(--line) shadow-xl shadow-black/50"
      :class="wide ? 'w-56' : 'w-28'"
      @mousedown.prevent
    >
      <li
        v-for="(item, i) in items"
        :id="`${id}-${i}`"
        :key="item.value"
        role="option"
        :aria-selected="item.value === value"
        :aria-disabled="item.disabled || undefined"
        class="chip !min-h-11 px-3 flex items-center gap-2"
        :class="[{ 'opacity-40 cursor-not-allowed': item.disabled }, i === active && !item.disabled && (item.value === value ? 'outline-2 -outline-offset-4 outline-(--on-orange)' : '!bg-(--raise)')]"
        @mousemove="item.disabled || (active = i)"
        @click="choose(item)"
      >
        <span v-if="item.prefix" :class="{ 'text-(--orange)': item.value !== value }">{{ item.prefix }}</span>
        <span class="truncate">{{ item.label }}</span>
        <svg v-if="item.value === value" class="ml-auto shrink-0" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true"><path d="M5 13l4 4L19 7" /></svg>
      </li>
    </ul>
  </div>
</template>
