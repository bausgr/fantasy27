<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { api } from '@/api/client';
import type { ContactMessage, ContactStatus } from '@/api/types';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import FormMessage from '@/components/FormMessage.vue';
import LoadState from '@/components/LoadState.vue';
import PaginationBar from '@/components/PaginationBar.vue';
import ToneBadge from '@/components/ToneBadge.vue';
import { useDebounced } from '@/composables/useDebounced';
import { useList } from '@/composables/useList';
import { useSubmit } from '@/composables/useSubmit';
import { formatDateTime } from '@/lib/format';
import { CONTACT_TOPIC_LABEL } from '@/lib/game';
import { useMessagesStore } from '@/stores/messages';
import { useToastStore } from '@/stores/toast';

const toast = useToastStore();
const messages = useMessagesStore();
const search = ref('');
const status = ref<'' | ContactStatus>('NEW');
const topic = ref('');
const debouncedSearch = useDebounced(search);
const { data, loading, error, page, reload } = useList<ContactMessage>('/api/contact-messages', () => ({
  search: debouncedSearch.value,
  status: status.value,
  topic: topic.value,
}));

// The opened message stays in the panel even when a filter hides it from the list (e.g. after "Mark handled").
const selected = ref<ContactMessage | null>(null);
const selectedId = computed(() => selected.value?.id ?? null);
const detail = ref<HTMLElement | null>(null);

async function open(item: ContactMessage) {
  selected.value = item;
  await nextTick();
  detail.value?.focus();
}

const replyHref = (item: ContactMessage) =>
  `mailto:${encodeURIComponent(item.email).replace('%40', '@')}?subject=${encodeURIComponent(`Re: ${CONTACT_TOPIC_LABEL[item.topic]} (Fantasy Land)`)}`;

const update = useSubmit();
async function setStatus(item: ContactMessage, next: ContactStatus) {
  const result = await update.run(() => api<ContactMessage>(`/api/contact-messages/${item.id}`, { method: 'PATCH', body: { status: next } }));
  if (!result.ok) return;
  selected.value = result.value;
  toast.show(next === 'HANDLED' ? 'Marked as handled.' : 'Message reopened.');
  void messages.refresh();
  await reload();
}

const confirmOpen = ref(false);
const remove = useSubmit();
function askDelete() {
  remove.reset();
  confirmOpen.value = true;
}
async function confirmDelete() {
  const item = selected.value;
  if (!item) return;
  const result = await remove.run(() => api(`/api/contact-messages/${item.id}`, { method: 'DELETE' }));
  if (!result.ok) return;
  confirmOpen.value = false;
  selected.value = null;
  toast.show('Message deleted.');
  void messages.refresh();
  void reload();
}
</script>

<template>
  <h1 class="sr-only">Messages</h1>
  <div class="grid gap-6 xl:grid-cols-[minmax(0,1fr)_26rem]">
    <section class="card min-w-0" aria-label="Messages from the Contact page">
      <div class="flex flex-wrap items-end gap-3 border-b border-slate-200 p-4">
        <div class="min-w-48 flex-1">
          <label for="msg-search" class="mb-1.5 block text-sm font-medium text-slate-700">Search</label>
          <input id="msg-search" v-model="search" type="search" class="field" placeholder="Name, email or text" />
        </div>
        <div>
          <label for="msg-status" class="mb-1.5 block text-sm font-medium text-slate-700">Status</label>
          <select id="msg-status" v-model="status" class="field">
            <option value="">All</option>
            <option value="NEW">New</option>
            <option value="HANDLED">Handled</option>
          </select>
        </div>
        <div>
          <label for="msg-topic" class="mb-1.5 block text-sm font-medium text-slate-700">Topic</label>
          <select id="msg-topic" v-model="topic" class="field">
            <option value="">All topics</option>
            <option v-for="(label, value) in CONTACT_TOPIC_LABEL" :key="value" :value="value">{{ label }}</option>
          </select>
        </div>
      </div>
      <div class="relative overflow-x-auto">
        <table class="w-full text-sm">
          <thead class="bg-slate-50">
            <tr>
              <th scope="col" class="th">From</th>
              <th scope="col" class="th hidden md:table-cell">Topic</th>
              <th scope="col" class="th">Status</th>
              <th scope="col" class="th hidden sm:table-cell">Received</th>
              <th scope="col" class="th"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <tr v-for="item in data?.items" :key="item.id" class="hover:bg-slate-50" :class="{ 'bg-brand-50': item.id === selectedId }">
              <td class="td min-w-0">
                <p class="font-medium text-slate-900">{{ item.name }}</p>
                <p class="truncate text-xs text-slate-600">{{ item.email }}<template v-if="item.user"> · player account</template></p>
              </td>
              <td class="td hidden md:table-cell">{{ CONTACT_TOPIC_LABEL[item.topic] }}</td>
              <td class="td">
                <ToneBadge v-if="item.status === 'NEW'" tone="warn" label="New" />
                <ToneBadge v-else tone="good" label="Handled" />
              </td>
              <td class="td hidden whitespace-nowrap sm:table-cell">{{ formatDateTime(item.createdAt) }}</td>
              <td class="td whitespace-nowrap text-right">
                <button type="button" class="btn-secondary" :aria-label="`Open the message from ${item.name}`" @click="open(item)">Open</button>
              </td>
            </tr>
          </tbody>
        </table>
        <LoadState :loading="loading" :error="error" :empty="!data?.items.length" :empty-text="status === 'NEW' ? 'No new messages.' : 'No messages.'" />
      </div>
      <PaginationBar v-if="data" v-model="page" :pages="data.pages" :total="data.total" label="messages" />
    </section>

    <section
      ref="detail"
      class="card min-w-0 self-start p-5 focus:outline-none"
      tabindex="-1"
      aria-labelledby="msg-detail-title"
    >
      <template v-if="selected">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <h2 id="msg-detail-title" class="text-lg font-semibold text-slate-900">{{ CONTACT_TOPIC_LABEL[selected.topic] }}</h2>
            <p class="text-sm text-slate-600">{{ formatDateTime(selected.createdAt) }}</p>
          </div>
          <ToneBadge v-if="selected.status === 'NEW'" tone="warn" label="New" />
          <ToneBadge v-else tone="good" label="Handled" />
        </div>
        <dl class="mt-4 grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
          <dt class="text-slate-600">From</dt>
          <dd class="font-medium text-slate-900">{{ selected.name }}</dd>
          <dt class="text-slate-600">Email</dt>
          <dd class="truncate"><a :href="replyHref(selected)" class="font-medium text-brand-700 hover:underline">{{ selected.email }}</a></dd>
          <dt class="text-slate-600">Account</dt>
          <dd>{{ selected.user ? `Player #${selected.user.id}` : 'Not signed in' }}</dd>
          <template v-if="selected.status === 'HANDLED'">
            <dt class="text-slate-600">Handled</dt>
            <dd>{{ formatDateTime(selected.handledAt) }}<template v-if="selected.handler"> by {{ selected.handler.name }}</template></dd>
          </template>
        </dl>
        <p class="mt-4 rounded-lg bg-slate-50 p-3 text-sm whitespace-pre-line text-slate-800">{{ selected.message }}</p>
        <FormMessage :message="update.message.value" />
        <div class="mt-4 flex flex-wrap gap-2">
          <a :href="replyHref(selected)" class="btn-primary"><i class="fa-solid fa-reply" aria-hidden="true"></i>Reply by email</a>
          <button v-if="selected.status === 'NEW'" type="button" class="btn-secondary" :disabled="update.saving.value" @click="setStatus(selected, 'HANDLED')">
            Mark handled
          </button>
          <button v-else type="button" class="btn-secondary" :disabled="update.saving.value" @click="setStatus(selected, 'NEW')">Reopen</button>
          <button type="button" class="btn-danger" @click="askDelete">Delete</button>
        </div>
      </template>
      <template v-else>
        <h2 id="msg-detail-title" class="text-lg font-semibold text-slate-900">Message</h2>
        <p class="mt-1 text-sm text-slate-600">Open a message to read it. Messages come from the player app's Contact page.</p>
      </template>
    </section>
  </div>

  <ConfirmDialog
    v-model:open="confirmOpen"
    :title="`Delete the message from ${selected?.name ?? ''}?`"
    message="This can't be undone."
    :busy="remove.saving.value"
    :error="remove.message.value"
    @confirm="confirmDelete"
  />
</template>
