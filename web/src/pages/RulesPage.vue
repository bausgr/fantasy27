<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api } from '@/api/client';
import type { ContentSection } from '@/api/types';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import FormField from '@/components/FormField.vue';
import FormMessage from '@/components/FormMessage.vue';
import LoadState from '@/components/LoadState.vue';
import ModalDialog from '@/components/ModalDialog.vue';
import { useSubmit } from '@/composables/useSubmit';
import { formatDateTime } from '@/lib/format';
import { CONTENT_TOKENS } from '@/lib/game';
import { useToastStore } from '@/stores/toast';

const toast = useToastStore();
const items = ref<ContentSection[]>([]);
const loading = ref(false);
const error = ref<string | null>(null);

async function load() {
  loading.value = true;
  error.value = null;
  try {
    items.value = (await api<{ items: ContentSection[] }>('/api/content-sections', { query: { page: 'rules' } })).items;
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Could not load the sections.';
  } finally {
    loading.value = false;
  }
}
onMounted(load);

type Form = { heading: string; anchor: string; body: string };
const editing = ref<ContentSection | null>(null);
const formOpen = ref(false);
const form = ref<Form>({ heading: '', anchor: '', body: '' });
const save = useSubmit();

function openForm(item: ContentSection | null) {
  editing.value = item;
  form.value = { heading: item?.heading ?? '', anchor: item?.anchor ?? '', body: item?.body ?? '' };
  save.reset();
  formOpen.value = true;
}

async function submit() {
  const item = editing.value;
  const result = await save.run(() =>
    item
      ? api<ContentSection>(`/api/content-sections/${item.id}`, { method: 'PATCH', body: form.value })
      : api<ContentSection>('/api/content-sections', { method: 'POST', body: { ...form.value, page: 'rules' } }),
  );
  if (!result.ok) return;
  formOpen.value = false;
  toast.show(item ? 'Section saved.' : 'Section added.');
  void load();
}

const move = useSubmit();
async function moveBy(index: number, step: -1 | 1) {
  const target = index + step;
  if (target < 0 || target >= items.value.length) return;
  const order = items.value.map((s) => s.id);
  [order[index], order[target]] = [order[target]!, order[index]!];
  const result = await move.run(() => api('/api/content-sections/order', { method: 'PUT', body: { page: 'rules', ids: order } }));
  if (!result.ok) {
    toast.show(move.message.value || 'The order could not be saved.');
    return;
  }
  await load();
  // Keep focus on the moved section's row: the same arrow, or the other one when that arrow is now disabled
  // (the section reached the top or the bottom).
  const atEdge = step < 0 ? target === 0 : target === order.length - 1;
  const arrow = (step < 0) !== atEdge ? 'up' : 'down';
  document.getElementById(`move-${arrow}-${order[target]}`)?.focus();
}

const deleting = ref<ContentSection | null>(null);
const confirmOpen = ref(false);
const remove = useSubmit();
function askDelete(item: ContentSection) {
  deleting.value = item;
  remove.reset();
  confirmOpen.value = true;
}
async function confirmDelete() {
  const item = deleting.value;
  if (!item) return;
  const result = await remove.run(() => api(`/api/content-sections/${item.id}`, { method: 'DELETE' }));
  if (!result.ok) return;
  confirmOpen.value = false;
  toast.show('Section deleted.');
  void load();
}

/** The player app's Rules page (outside the admin base path). */
const previewHref = (anchor: string) => `/rules#${anchor}`;
const tokenHelp = `Plain text: a blank line starts a paragraph; lines starting with “- ” make a list. ${CONTENT_TOKENS.join(', ')} are filled in from the game settings.`;
</script>

<template>
  <h1 class="sr-only">Rules text</h1>
  <section class="card min-w-0" aria-labelledby="rules-title">
    <div class="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 p-4">
      <div>
        <h2 id="rules-title" class="font-semibold text-slate-900">Rules page sections</h2>
        <p class="text-sm text-slate-600">Shown in this order on the player app's Rules page. The PIR table, the coach table and the availability legend are added by the app under the sections with the anchors <code>scoring</code>, <code>coach</code> and <code>availability</code>.</p>
      </div>
      <div class="flex gap-2">
        <a href="/rules" target="_blank" rel="noopener" class="btn-secondary"><i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i>View page<span class="sr-only"> (opens in a new tab)</span></a>
        <button type="button" class="btn-primary" @click="openForm(null)"><i class="fa-solid fa-plus" aria-hidden="true"></i>Add section</button>
      </div>
    </div>
    <div class="relative overflow-x-auto">
      <table class="w-full text-sm">
        <thead class="bg-slate-50">
          <tr>
            <th scope="col" class="th w-24">Order</th>
            <th scope="col" class="th">Heading</th>
            <th scope="col" class="th hidden md:table-cell">Anchor</th>
            <th scope="col" class="th hidden lg:table-cell">Saved</th>
            <th scope="col" class="th"><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <tr v-for="(item, index) in items" :key="item.id" class="hover:bg-slate-50">
            <td class="td whitespace-nowrap">
              <button
                :id="`move-up-${item.id}`"
                type="button"
                class="icon-btn"
                :disabled="index === 0 || move.saving.value"
                :aria-label="`Move ${item.heading} up`"
                @click="moveBy(index, -1)"
              >
                <i class="fa-solid fa-arrow-up" aria-hidden="true"></i>
              </button>
              <button
                :id="`move-down-${item.id}`"
                type="button"
                class="icon-btn"
                :disabled="index === items.length - 1 || move.saving.value"
                :aria-label="`Move ${item.heading} down`"
                @click="moveBy(index, 1)"
              >
                <i class="fa-solid fa-arrow-down" aria-hidden="true"></i>
              </button>
            </td>
            <td class="td">
              <p class="font-medium text-slate-900">{{ item.heading }}</p>
              <p class="line-clamp-1 text-xs text-slate-600">{{ item.body }}</p>
            </td>
            <td class="td hidden font-mono text-xs md:table-cell">#{{ item.anchor }}</td>
            <td class="td hidden whitespace-nowrap lg:table-cell">
              {{ formatDateTime(item.updatedAt) }}<span v-if="item.editor" class="text-slate-600"> · {{ item.editor.name }}</span>
            </td>
            <td class="td whitespace-nowrap text-right">
              <a :href="previewHref(item.anchor)" target="_blank" rel="noopener" class="icon-btn" :aria-label="`Preview ${item.heading} (opens in a new tab)`">
                <i class="fa-solid fa-eye" aria-hidden="true"></i>
              </a>
              <button type="button" class="icon-btn" :aria-label="`Edit ${item.heading}`" @click="openForm(item)"><i class="fa-solid fa-pen" aria-hidden="true"></i></button>
              <button type="button" class="icon-btn hover:text-rose-700" :aria-label="`Delete ${item.heading}`" @click="askDelete(item)"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
            </td>
          </tr>
        </tbody>
      </table>
      <LoadState :loading="loading" :error="error" :empty="!items.length" empty-text="No sections yet." />
    </div>
  </section>

  <ModalDialog v-model:open="formOpen" size="xl" :title="editing ? 'Edit section' : 'Add section'" :description="tokenHelp" @submit="submit">
    <FormMessage :message="save.message.value" />
    <div class="grid gap-4 sm:grid-cols-2">
      <FormField v-model="form.heading" label="Heading" :error="save.errors.value['heading']" required />
      <FormField v-model="form.anchor" label="Anchor" hint="Lowercase letters, numbers and dashes; the page link is /rules#anchor." :error="save.errors.value['anchor']" required />
      <div class="sm:col-span-2">
        <FormField label="Text" :error="save.errors.value['body']" required>
          <template #default="{ id, invalid, describedBy }">
            <textarea :id="id" v-model="form.body" rows="12" maxlength="10000" class="field h-auto py-2" :aria-invalid="invalid || undefined" :aria-describedby="describedBy"></textarea>
          </template>
        </FormField>
      </div>
    </div>
    <template #actions>
      <button type="submit" class="btn-primary" :disabled="save.saving.value">Save section</button>
    </template>
  </ModalDialog>

  <ConfirmDialog
    v-model:open="confirmOpen"
    :title="`Delete “${deleting?.heading ?? ''}”?`"
    message="The section disappears from the Rules page. This can't be undone."
    :busy="remove.saving.value"
    :error="remove.message.value"
    @confirm="confirmDelete"
  />
</template>
