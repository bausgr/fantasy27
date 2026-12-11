<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api } from '@/api/client';
import type { Prize } from '@/api/types';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import FormField from '@/components/FormField.vue';
import FormMessage from '@/components/FormMessage.vue';
import LoadState from '@/components/LoadState.vue';
import ModalDialog from '@/components/ModalDialog.vue';
import { useSubmit } from '@/composables/useSubmit';
import { IMAGE_HOSTS_HINT } from '@/lib/game';
import { seasonLabel } from '@/lib/format';
import { textForm } from '@/lib/forms';
import { useSeasonStore } from '@/stores/season';
import { useToastStore } from '@/stores/toast';

const toast = useToastStore();
const season = useSeasonStore();
const items = ref<Prize[]>([]);
const loading = ref(true);
const error = ref<string | null>(null);

async function load() {
  loading.value = true;
  try {
    items.value = (await api<{ items: Prize[] }>('/api/prizes', { query: { season: season.current } })).items;
    error.value = null;
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Could not load the prizes.';
  } finally {
    loading.value = false;
  }
}
onMounted(load);

const KEYS = ['title', 'description', 'rankFrom', 'rankTo', 'imageUrl', 'sortOrder'] as const;
const editing = ref<Prize | null>(null);
const formOpen = ref(false);
const form = ref(textForm(null, KEYS));
const save = useSubmit();

function openForm(prize: Prize | null) {
  editing.value = prize;
  form.value = textForm(prize ?? { sortOrder: items.value.length, rankFrom: 1, rankTo: 1 }, KEYS);
  save.reset();
  formOpen.value = true;
}

async function submit() {
  const prize = editing.value;
  const body = { ...form.value, seasonCode: prize?.seasonCode ?? season.current };
  const result = await save.run(() =>
    prize ? api<Prize>(`/api/prizes/${prize.id}`, { method: 'PATCH', body }) : api<Prize>('/api/prizes', { method: 'POST', body }),
  );
  if (!result.ok) return;
  formOpen.value = false;
  toast.show(prize ? 'Prize saved.' : 'Prize added.');
  void load();
}

const deleting = ref<Prize | null>(null);
const confirmOpen = ref(false);
const remove = useSubmit();
function askDelete(prize: Prize) {
  deleting.value = prize;
  remove.reset();
  confirmOpen.value = true;
}
async function confirmDelete() {
  const prize = deleting.value;
  if (!prize) return;
  const result = await remove.run(() => api(`/api/prizes/${prize.id}`, { method: 'DELETE' }));
  if (!result.ok) return;
  confirmOpen.value = false;
  toast.show('Prize deleted.');
  void load();
}

const ranks = (p: Prize) => (p.rankFrom === p.rankTo ? `#${p.rankFrom}` : `#${p.rankFrom}–${p.rankTo}`);
</script>

<template>
  <h1 class="sr-only">Prizes</h1>
  <section class="card min-w-0">
    <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4">
      <p class="text-sm text-slate-600">Prizes page content for season {{ seasonLabel(season.current) }}, in display order.</p>
      <button type="button" class="btn-primary" @click="openForm(null)"><i class="fa-solid fa-plus" aria-hidden="true"></i>Add prize</button>
    </div>
    <div class="relative overflow-x-auto">
      <table class="num w-full text-sm">
        <thead class="bg-slate-50">
          <tr>
            <th scope="col" class="th">Order</th>
            <th scope="col" class="th">Ranks</th>
            <th scope="col" class="th">Prize</th>
            <th scope="col" class="th"><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <tr v-for="prize in items" :key="prize.id" class="hover:bg-slate-50">
            <td class="td text-slate-500">{{ prize.sortOrder }}</td>
            <td class="td whitespace-nowrap font-medium">{{ ranks(prize) }}</td>
            <td class="td">
              <p class="font-medium text-slate-900">{{ prize.title }}</p>
              <p v-if="prize.description" class="line-clamp-2 text-xs text-slate-600">{{ prize.description }}</p>
            </td>
            <td class="td whitespace-nowrap text-right">
              <button type="button" class="icon-btn" :aria-label="`Edit ${prize.title}`" @click="openForm(prize)"><i class="fa-solid fa-pen" aria-hidden="true"></i></button>
              <button type="button" class="icon-btn hover:text-rose-700" :aria-label="`Delete ${prize.title}`" @click="askDelete(prize)"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
            </td>
          </tr>
        </tbody>
      </table>
      <LoadState :loading="loading" :error="error" :empty="!items.length" empty-text="No prizes for this season yet." />
    </div>
  </section>

  <ModalDialog v-model:open="formOpen" size="lg" :title="editing ? 'Edit prize' : 'Add prize'" @submit="submit">
    <FormMessage :message="save.message.value" />
    <div class="grid gap-4 sm:grid-cols-3">
      <div class="sm:col-span-3">
        <FormField v-model="form.title" label="Title" :error="save.errors.value['title']" required />
      </div>
      <FormField v-model="form.rankFrom" label="Rank from" type="number" :error="save.errors.value['rankFrom']" required />
      <FormField v-model="form.rankTo" label="Rank to" type="number" :error="save.errors.value['rankTo']" required />
      <FormField v-model="form.sortOrder" label="Display order" type="number" :error="save.errors.value['sortOrder']" required />
      <div class="sm:col-span-3">
        <FormField label="Description" :error="save.errors.value['description']">
          <template #default="{ id, invalid, describedBy }">
            <textarea :id="id" v-model="form.description" rows="4" maxlength="2000" class="field h-auto py-2" :aria-invalid="invalid || undefined" :aria-describedby="describedBy"></textarea>
          </template>
        </FormField>
      </div>
      <div class="sm:col-span-3">
        <FormField v-model="form.imageUrl" label="Image URL" type="url" placeholder="https://" :hint="IMAGE_HOSTS_HINT" :error="save.errors.value['imageUrl']" />
      </div>
    </div>
    <template #actions>
      <button type="submit" class="btn-primary" :disabled="save.saving.value">Save prize</button>
    </template>
  </ModalDialog>

  <ConfirmDialog
    v-model:open="confirmOpen"
    :title="`Delete “${deleting?.title ?? ''}”?`"
    message="This can't be undone."
    :busy="remove.saving.value"
    :error="remove.message.value"
    @confirm="confirmDelete"
  />
</template>
