<script setup lang="ts">
import { ref } from 'vue';
import { api } from '@/api/client';
import type { Job, News } from '@/api/types';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import FormField from '@/components/FormField.vue';
import FormMessage from '@/components/FormMessage.vue';
import JobProgress from '@/components/JobProgress.vue';
import LoadState from '@/components/LoadState.vue';
import ModalDialog from '@/components/ModalDialog.vue';
import PaginationBar from '@/components/PaginationBar.vue';
import ToneBadge from '@/components/ToneBadge.vue';
import { useDebounced } from '@/composables/useDebounced';
import { useList } from '@/composables/useList';
import { useSubmit } from '@/composables/useSubmit';
import { formatDateTime } from '@/lib/format';
import { browserTimeZone, fromDateTimeLocal, IMAGE_HOSTS_HINT, toDateTimeLocal } from '@/lib/game';
import { useToastStore } from '@/stores/toast';

const toast = useToastStore();
const search = ref('');
const state = ref('');
const debouncedSearch = useDebounced(search);
const { data, loading, error, page, reload } = useList<News>('/api/news', () => ({ search: debouncedSearch.value, state: state.value }));
const timeZone = browserTimeZone();

type Form = { title: string; slug: string; summary: string; body: string; imageUrl: string; publishedAt: string };
const editing = ref<News | null>(null);
const formOpen = ref(false);
const form = ref<Form>({ title: '', slug: '', summary: '', body: '', imageUrl: '', publishedAt: '' });
const save = useSubmit();

function openForm(item: News | null) {
  editing.value = item;
  form.value = {
    title: item?.title ?? '',
    slug: item?.slug ?? '',
    summary: item?.summary ?? '',
    body: item?.body ?? '',
    imageUrl: item?.imageUrl ?? '',
    publishedAt: toDateTimeLocal(item?.publishedAt),
  };
  save.reset();
  formOpen.value = true;
}

async function submit() {
  const item = editing.value;
  const body = { ...form.value, publishedAt: fromDateTimeLocal(form.value.publishedAt) };
  const result = await save.run(() =>
    item ? api<News>(`/api/news/${item.id}`, { method: 'PATCH', body }) : api<News>('/api/news', { method: 'POST', body }),
  );
  if (!result.ok) return;
  formOpen.value = false;
  toast.show(item ? 'News item saved.' : 'News item added.');
  void reload();
}

function publishNow() {
  form.value.publishedAt = toDateTimeLocal(new Date().toISOString());
}

// ---- EuroLeague's news page: adds the items that aren't here yet, never changes one that is ----
const jobId = ref<number | null>(null);
const fetching = ref(false);
async function getEuroleagueNews() {
  fetching.value = true;
  try {
    jobId.value = (await api<Job>('/api/news/fetch', { method: 'POST' })).id;
  } catch (err) {
    fetching.value = false;
    toast.show(err instanceof Error ? err.message : 'Could not start.', 'error');
  }
}
function fetched(job: Job) {
  fetching.value = false;
  if (job.status !== 'SUCCEEDED') {
    toast.show('Could not get the EuroLeague news. Nothing was changed.', 'error');
    return;
  }
  const added = Number(job.result?.['added'] ?? 0);
  toast.show(added === 0 ? 'No new EuroLeague news.' : `${added} EuroLeague news ${added === 1 ? 'item' : 'items'} added.`);
  void reload();
}

const deleting = ref<News | null>(null);
const confirmOpen = ref(false);
const remove = useSubmit();
function askDelete(item: News) {
  deleting.value = item;
  remove.reset();
  confirmOpen.value = true;
}
async function confirmDelete() {
  const item = deleting.value;
  if (!item) return;
  const result = await remove.run(() => api(`/api/news/${item.id}`, { method: 'DELETE' }));
  if (!result.ok) return;
  confirmOpen.value = false;
  toast.show('News item deleted.');
  void reload();
}

const isScheduled = (item: News) => item.publishedAt !== null && new Date(item.publishedAt).getTime() > Date.now();
</script>

<template>
  <h1 class="sr-only">News</h1>
  <section class="card min-w-0">
    <div class="flex flex-wrap items-end gap-3 border-b border-slate-200 p-4">
      <div class="min-w-48 flex-1">
        <label for="news-search" class="mb-1.5 block text-sm font-medium text-slate-700">Search</label>
        <input id="news-search" v-model="search" type="search" class="field" placeholder="Title or slug" />
      </div>
      <div>
        <label for="news-state" class="mb-1.5 block text-sm font-medium text-slate-700">State</label>
        <select id="news-state" v-model="state" class="field">
          <option value="">All</option>
          <option value="published">Published</option>
          <option value="draft">Draft</option>
        </select>
      </div>
      <button type="button" class="btn-secondary" :disabled="fetching" @click="getEuroleagueNews"><i class="fa-solid fa-download" aria-hidden="true"></i>Get EuroLeague news</button>
      <button type="button" class="btn-primary" @click="openForm(null)"><i class="fa-solid fa-plus" aria-hidden="true"></i>Add news</button>
    </div>
    <div v-if="jobId !== null" class="border-b border-slate-200 p-4"><JobProgress :job-id="jobId" label="Get EuroLeague news" @finished="fetched" /></div>
    <div class="relative overflow-x-auto">
      <table class="w-full text-sm">
        <thead class="bg-slate-50">
          <tr>
            <th scope="col" class="th">Title</th>
            <th scope="col" class="th">State</th>
            <th scope="col" class="th hidden md:table-cell">Published</th>
            <th scope="col" class="th hidden md:table-cell">Author</th>
            <th scope="col" class="th"><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <tr v-for="item in data?.items" :key="item.id" class="hover:bg-slate-50">
            <td class="td">
              <p class="font-medium text-slate-900">{{ item.title }}</p>
              <p class="font-mono text-xs text-slate-500">{{ item.slug }}</p>
            </td>
            <td class="td">
              <ToneBadge v-if="!item.publishedAt" tone="neutral" label="Draft" />
              <ToneBadge v-else-if="isScheduled(item)" tone="warn" label="Scheduled" />
              <ToneBadge v-else tone="good" label="Published" />
            </td>
            <td class="td hidden whitespace-nowrap md:table-cell">{{ formatDateTime(item.publishedAt) }}</td>
            <td class="td hidden md:table-cell">{{ item.author?.name ?? '—' }}</td>
            <td class="td whitespace-nowrap text-right">
              <button type="button" class="icon-btn" :aria-label="`Edit ${item.title}`" @click="openForm(item)"><i class="fa-solid fa-pen" aria-hidden="true"></i></button>
              <button type="button" class="icon-btn hover:text-rose-700" :aria-label="`Delete ${item.title}`" @click="askDelete(item)"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
            </td>
          </tr>
        </tbody>
      </table>
      <LoadState :loading="loading" :error="error" :empty="!data?.items.length" empty-text="No news yet." />
    </div>
    <PaginationBar v-if="data" v-model="page" :pages="data.pages" :total="data.total" label="news items" />
  </section>

  <ModalDialog
    v-model:open="formOpen"
    size="xl"
    :title="editing ? 'Edit news item' : 'Add news'"
    description="Plain text: a blank line starts a new paragraph. Leave “Publish at” empty to keep it a draft."
    @submit="submit"
  >
    <FormMessage :message="save.message.value" />
    <div class="grid gap-4 sm:grid-cols-2">
      <FormField v-model="form.title" label="Title" :error="save.errors.value['title']" required />
      <FormField v-model="form.slug" label="Slug" hint="Empty: made from the title." :error="save.errors.value['slug']" />
      <div class="sm:col-span-2">
        <FormField v-model="form.summary" label="Summary" hint="One or two sentences for the list." :error="save.errors.value['summary']" />
      </div>
      <div class="sm:col-span-2">
        <FormField label="Text" :error="save.errors.value['body']" required>
          <template #default="{ id, invalid, describedBy }">
            <textarea :id="id" v-model="form.body" rows="10" maxlength="20000" class="field h-auto py-2" :aria-invalid="invalid || undefined" :aria-describedby="describedBy"></textarea>
          </template>
        </FormField>
      </div>
      <FormField v-model="form.imageUrl" label="Image URL" type="url" placeholder="https://" :hint="IMAGE_HOSTS_HINT" :error="save.errors.value['imageUrl']" />
      <div>
        <FormField v-model="form.publishedAt" label="Publish at" type="datetime-local" :hint="`Your time zone: ${timeZone}.`" :error="save.errors.value['publishedAt']" />
        <button type="button" class="mt-1 text-sm font-medium text-brand-700 hover:underline" @click="publishNow">Now</button>
      </div>
    </div>
    <template #actions>
      <button type="submit" class="btn-primary" :disabled="save.saving.value">Save news</button>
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
