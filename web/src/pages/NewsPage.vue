<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { api, ApiError } from '@/api/client';
import type { GameSettings, Job, News } from '@/api/types';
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
  void loadSettings();
  if (job.status !== 'SUCCEEDED') {
    toast.show('Could not get the EuroLeague news. Nothing was changed.', 'error');
    return;
  }
  const added = Number(job.result?.['added'] ?? 0);
  toast.show(added === 0 ? 'No new EuroLeague news.' : `${added} EuroLeague news ${added === 1 ? 'item' : 'items'} added.`);
  void reload();
}

// ---- By itself: the switch and the interval (game settings) ----
const settings = ref<GameSettings | null>(null);
const settingsError = ref<string | null>(null);
// v-model on a number input gives a number (or '' when emptied; the server answers "Enter a number.").
const auto = reactive<{ enabled: boolean; minutes: number | '' }>({ enabled: false, minutes: 240 });
const savingAuto = ref(false);
const minutesError = ref<string | null>(null);
async function loadSettings(fillForm = false) {
  try {
    const loaded = await api<GameSettings>('/api/game-settings');
    settings.value = loaded;
    settingsError.value = null;
    // Not after a run: the admin may be changing them.
    if (!fillForm) return;
    auto.enabled = loaded.newsFetchEnabled ?? false;
    auto.minutes = loaded.newsFetchMinutes ?? 240;
  } catch (err) {
    settingsError.value = err instanceof Error ? err.message : 'Could not load the settings.';
  }
}
onMounted(() => loadSettings(true));
async function saveAuto() {
  savingAuto.value = true;
  minutesError.value = null;
  try {
    await api('/api/game-settings', { method: 'PATCH', body: { newsFetchEnabled: auto.enabled, newsFetchMinutes: auto.minutes } });
    toast.show('EuroLeague news settings saved.');
    await loadSettings(true);
  } catch (err) {
    if (err instanceof ApiError && err.fields['newsFetchMinutes']) minutesError.value = err.fields['newsFetchMinutes'][0] ?? 'Check the interval.';
    else toast.show(err instanceof Error ? err.message : 'Could not save the settings.', 'error');
  } finally {
    savingAuto.value = false;
  }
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
    <div class="grid gap-3 border-b border-slate-200 p-4">
      <h2 class="text-sm font-semibold text-slate-900">EuroLeague news</h2>
      <p v-if="settingsError" class="text-sm text-rose-800" role="alert">{{ settingsError }}</p>
      <p v-else-if="settings && !settings.exists" class="text-sm text-slate-700">Save the game settings first.</p>
      <template v-else-if="settings">
        <form class="flex flex-wrap items-end gap-4" novalidate @submit.prevent="saveAuto">
          <label class="flex h-10 items-center gap-2 text-sm text-slate-700">
            <input v-model="auto.enabled" type="checkbox" class="h-4 w-4 rounded border-slate-400 accent-brand-700" />
            Run automatically (at any time, also while games are on)
          </label>
          <div>
            <label for="news-minutes" class="mb-1.5 block text-sm font-medium text-slate-700">Every (minutes)</label>
            <input
              id="news-minutes"
              v-model="auto.minutes"
              type="number"
              min="5"
              max="1440"
              class="field w-28"
              :aria-invalid="minutesError ? true : undefined"
              :aria-describedby="minutesError ? 'news-minutes-error' : undefined"
            />
            <p v-if="minutesError" id="news-minutes-error" class="mt-1 text-xs text-rose-800">{{ minutesError }}</p>
          </div>
          <button type="submit" class="btn-secondary" :disabled="savingAuto">Save</button>
          <p class="flex h-10 items-center text-sm text-slate-700">Last run: {{ settings.newsLastRunAt ? formatDateTime(settings.newsLastRunAt) : 'never' }}</p>
        </form>
        <p v-if="settings.newsError" class="text-sm text-rose-800">The last run failed: {{ settings.newsError }}</p>
        <p class="text-sm text-slate-600">New items are published at once. To hide one, empty its “Publish at”: a deleted item comes back while it is still on EuroLeague's page.</p>
      </template>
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
