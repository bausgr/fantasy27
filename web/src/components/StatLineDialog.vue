<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { api } from '@/api/client';
import type { StatLine } from '@/api/types';
import { minutes, parseMinutes } from '@/lib/format';
import { useSubmit } from '@/composables/useSubmit';
import FormField from './FormField.vue';
import FormMessage from './FormMessage.vue';
import ModalDialog from './ModalDialog.vue';

const open = defineModel<boolean>('open', { required: true });
const props = defineProps<{
  /** The line to edit; null to add a line to `gameCode`. */
  line: StatLine | null;
  gameCode: string;
  isHome?: boolean;
  teamLabel?: string;
}>();
const emit = defineEmits<{ saved: [line: StatLine]; deleted: [] }>();

const COUNTS = [
  ['points', 'Points'],
  ['fieldGoalsMade2', '2FG made'],
  ['fieldGoalsAttempted2', '2FG att.'],
  ['fieldGoalsMade3', '3FG made'],
  ['fieldGoalsAttempted3', '3FG att.'],
  ['freeThrowsMade', 'FT made'],
  ['freeThrowsAttempted', 'FT att.'],
  ['offensiveRebounds', 'Off. rebounds'],
  ['defensiveRebounds', 'Def. rebounds'],
  ['totalRebounds', 'Rebounds'],
  ['assistances', 'Assists'],
  ['steals', 'Steals'],
  ['turnovers', 'Turnovers'],
  ['blocksFavour', 'Blocks'],
  ['blocksAgainst', 'Blocks against'],
  ['foulsCommited', 'Fouls'],
  ['foulsReceived', 'Fouls drawn'],
  ['plusMinus', '+/-'],
  ['valuation', 'PIR'],
] as const;
type CountKey = (typeof COUNTS)[number][0];

const playerCode = ref('');
const dorsal = ref('');
const time = ref('');
const starter = ref(false);
const counts = ref({} as Record<CountKey, string>);
const confirmingDelete = ref(false);
const save = useSubmit();
const timeError = ref<string | undefined>();

watch(open, (isOpen) => {
  if (!isOpen) return;
  const line = props.line;
  playerCode.value = line?.playerCode ?? '';
  dorsal.value = line?.dorsal == null ? '' : String(line.dorsal);
  time.value = line ? minutes(line.timePlayed) : '0:00';
  starter.value = line?.startFive ?? false;
  counts.value = Object.fromEntries(COUNTS.map(([key]) => [key, String(line?.[key] ?? 0)])) as Record<CountKey, string>;
  confirmingDelete.value = false;
  timeError.value = undefined;
  save.reset();
});

const title = computed(() =>
  props.line ? `Edit stats · ${props.line.player?.name ?? props.line.playerCode}` : `Add stat line${props.teamLabel ? ` · ${props.teamLabel}` : ''}`,
);
const key = computed(() => props.line && `/api/stat-lines/${encodeURIComponent(props.line.gameCode)}/${encodeURIComponent(props.line.playerCode)}`);

async function submit() {
  const seconds = parseMinutes(time.value);
  timeError.value = seconds === undefined ? 'Use minutes:seconds, e.g. 24:05.' : undefined;
  if (seconds === undefined) return;
  // The server derives field-goal totals and accuracy from these numbers.
  const body = {
    ...counts.value,
    dorsal: dorsal.value,
    timePlayed: seconds,
    startFive: starter.value,
  };
  const result = await save.run(() =>
    key.value
      ? api<StatLine>(key.value, { method: 'PATCH', body })
      : api<StatLine>('/api/stat-lines', {
          method: 'POST',
          body: {
            ...body,
            gameCode: props.gameCode,
            playerCode: playerCode.value,
            isHome: props.isHome ?? true,
            startFive2: false,
          },
        }),
  );
  if (!result.ok) return;
  open.value = false;
  emit('saved', result.value);
}

async function remove() {
  if (!key.value) return;
  const path = key.value;
  const result = await save.run(() => api(path, { method: 'DELETE' }));
  if (!result.ok) return;
  open.value = false;
  emit('deleted');
}
</script>

<template>
  <ModalDialog
    v-model:open="open"
    size="xl"
    :title="title"
    :description="line ? 'Saving locks this line so the sync keeps your values.' : 'Lines added here are locked; the sync never overwrites them.'"
    @submit="submit"
  >
    <FormMessage :message="save.message.value" />
    <div class="num grid grid-cols-2 gap-3 sm:grid-cols-4">
      <FormField v-if="!line" v-model="playerCode" class="col-span-2" label="Person code" hint="The player must exist on the Players page." :error="save.errors.value['playerCode']" required />
      <FormField v-model="time" label="Minutes (m:ss)" :error="timeError ?? save.errors.value['timePlayed']" inputmode="numeric" />
      <FormField v-model="dorsal" label="Jersey #" type="number" :error="save.errors.value['dorsal']" />
      <FormField v-for="[k, label] in COUNTS" :key="k" v-model="counts[k]" :label="label" type="number" :error="save.errors.value[k]" />
    </div>
    <label class="flex items-center gap-2 text-sm text-slate-700"><input v-model="starter" type="checkbox" class="h-4 w-4 rounded border-slate-400 accent-brand-700" /> Starter</label>
    <template #footer-start>
      <div v-if="line" class="mr-auto flex items-center gap-2">
        <template v-if="confirmingDelete">
          <span class="text-sm text-slate-700">Delete this line?</span>
          <button type="button" class="btn-danger h-9" :disabled="save.saving.value" @click="remove">Yes, delete</button>
          <button type="button" class="btn-secondary h-9" @click="confirmingDelete = false">No</button>
        </template>
        <button v-else type="button" class="btn h-9 text-rose-700 hover:bg-rose-50" @click="confirmingDelete = true">
          <i class="fa-solid fa-trash" aria-hidden="true"></i>Delete line
        </button>
      </div>
    </template>
    <template #actions>
      <button type="submit" class="btn-primary" :disabled="save.saving.value">Save line</button>
    </template>
  </ModalDialog>
</template>
