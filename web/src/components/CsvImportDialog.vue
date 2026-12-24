<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { api } from '@/api/client';
import type { ImportPreview } from '@/api/types';
import { useSubmit } from '@/composables/useSubmit';
import { useClubTag } from '@/composables/useTeams';
import { credits } from '@/lib/game';
import FormField from './FormField.vue';
import FormMessage from './FormMessage.vue';
import ModalDialog from './ModalDialog.vue';

/** "Import initial values": paste or load a CSV, preview the matches, then save. */
const open = defineModel<boolean>('open', { required: true });
const props = defineProps<{ season: string }>();
const emit = defineEmits<{ saved: [count: number] }>();

const MAX_LENGTH = 60_000;
const csv = ref('');
const preview = ref<ImportPreview | null>(null);
const onlyChanges = ref(true);
const request = useSubmit();
const clubTag = useClubTag();

watch(open, (value) => {
  if (!value) return;
  csv.value = '';
  preview.value = null;
  request.reset();
});
// Any edit invalidates the preview: the admin must preview what is saved.
watch(csv, () => (preview.value = null));

const rows = computed(() => (preview.value?.matched ?? []).filter((row) => !onlyChanges.value || row.changed));

async function loadFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;
  if (file.size > MAX_LENGTH) {
    request.message.value = 'The file is too large (max 60,000 characters).';
    return;
  }
  csv.value = await file.text();
}

async function run(confirm: boolean) {
  const result = await request.run(() =>
    api<ImportPreview>('/api/game-players/import-values', { method: 'POST', body: { season: props.season, csv: csv.value, confirm } }),
  );
  if (!result.ok) return;
  preview.value = result.value;
  if (confirm) {
    open.value = false;
    emit('saved', result.value.saved);
  }
}
</script>

<template>
  <ModalDialog
    v-model:open="open"
    size="xl"
    title="Import initial values"
    description="Header: player_code,initial_value — or name,team_code,initial_value. Values in credits, one decimal (e.g. 12.5). Preview first; nothing is saved until you confirm."
    @submit="run(Boolean(preview))"
  >
    <FormMessage :message="request.message.value" />
    <FormField label="CSV" :error="request.errors.value['csv']" hint="Paste the rows, or load a .csv file below." required>
      <template #default="{ id, invalid, describedBy }">
        <textarea
          :id="id"
          v-model="csv"
          rows="8"
          class="field h-auto py-2 font-mono text-xs"
          :maxlength="MAX_LENGTH"
          :aria-invalid="invalid || undefined"
          :aria-describedby="describedBy"
          placeholder="player_code,initial_value&#10;P003733,12.5"
        ></textarea>
      </template>
    </FormField>
    <div>
      <label for="csv-file" class="mb-1.5 block text-sm font-medium text-slate-700">Load a file</label>
      <input id="csv-file" type="file" accept=".csv,text/csv,text/plain" class="text-sm text-slate-700" @change="loadFile" />
    </div>

    <section v-if="preview" aria-labelledby="preview-title" class="space-y-3">
      <h3 id="preview-title" class="font-semibold text-slate-900">Preview</h3>
      <p class="num text-sm text-slate-700" aria-live="polite">
        {{ preview.matched.length }} matched ({{ preview.changes }} changed) · {{ preview.unmatched.length }} not matched
      </p>
      <label class="flex items-center gap-2 text-sm text-slate-700">
        <input v-model="onlyChanges" type="checkbox" class="h-4 w-4 rounded border-slate-400 accent-brand-700" /> Show changed values only
      </label>
      <div class="relative max-h-64 overflow-auto rounded-lg border border-slate-200">
        <table class="num w-full text-sm">
          <thead class="sticky top-0 bg-slate-50">
            <tr>
              <th scope="col" class="th">Line</th>
              <th scope="col" class="th">Player</th>
              <th scope="col" class="th">Team</th>
              <th scope="col" class="th text-right">Now</th>
              <th scope="col" class="th text-right">New</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <tr v-for="row in rows" :key="row.playerId">
              <td class="td text-slate-500">{{ row.line }}</td>
              <td class="td font-medium text-slate-900">{{ row.name }} <span class="font-mono text-xs text-slate-500">{{ row.playerCode }}</span></td>
              <td class="td">{{ clubTag(row.teamCode) }}</td>
              <td class="td text-right">{{ credits(row.current) }}</td>
              <td class="td text-right font-semibold" :class="row.changed ? 'text-brand-700' : 'text-slate-600'">{{ credits(row.next) }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="!rows.length" class="px-4 py-6 text-center text-sm text-slate-600">No rows to show.</p>
      </div>
      <div v-if="preview.unmatched.length" class="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200 ring-inset">
        <p class="font-medium">Not matched (these lines are skipped):</p>
        <ul class="mt-1 max-h-32 list-disc space-y-0.5 overflow-auto pl-5 text-xs">
          <li v-for="problem in preview.unmatched" :key="problem.line">
            Line {{ problem.line }}: <span class="font-mono">{{ problem.text }}</span> — {{ problem.reason }}
          </li>
        </ul>
      </div>
    </section>

    <template #actions>
      <button v-if="!preview" type="submit" class="btn-primary" :disabled="request.saving.value || !csv.trim()">Preview</button>
      <button v-else type="submit" class="btn-primary" :disabled="request.saving.value || preview.matched.length === 0">Save values</button>
    </template>
  </ModalDialog>
</template>
