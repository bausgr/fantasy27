<script setup lang="ts">
import { ref } from 'vue';
import { api } from '@/api/client';
import type { User } from '@/api/types';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import FormField from '@/components/FormField.vue';
import FormMessage from '@/components/FormMessage.vue';
import LoadState from '@/components/LoadState.vue';
import ModalDialog from '@/components/ModalDialog.vue';
import PaginationBar from '@/components/PaginationBar.vue';
import { useDebounced } from '@/composables/useDebounced';
import { useList } from '@/composables/useList';
import { useSubmit } from '@/composables/useSubmit';
import { formatDate } from '@/lib/format';
import { useSessionStore } from '@/stores/session';
import { useToastStore } from '@/stores/toast';

const session = useSessionStore();
const toast = useToastStore();
const search = ref('');
const role = ref('');
const status = ref('');
const debouncedSearch = useDebounced(search);
const { data, loading, error, page, reload } = useList<User>('/api/users', () => ({ search: debouncedSearch.value, role: role.value, status: status.value }));

const editing = ref<User | null>(null);
const formOpen = ref(false);
const form = ref({ name: '', email: '', role: 'ADMIN' as User['role'], status: 'ACTIVE' as User['status'], password: '' });
const save = useSubmit();

function openForm(user: User | null) {
  editing.value = user;
  form.value = { name: user?.name ?? '', email: user?.email ?? '', role: user?.role ?? 'ADMIN', status: user?.status ?? 'ACTIVE', password: '' };
  save.reset();
  formOpen.value = true;
}

async function submit() {
  const user = editing.value;
  const { password, ...fields } = form.value;
  const body = password ? { ...fields, password } : fields;
  const result = await save.run(() =>
    user ? api<User>(`/api/users/${user.id}`, { method: 'PATCH', body }) : api<User>('/api/users', { method: 'POST', body }),
  );
  if (!result.ok) return;
  formOpen.value = false;
  toast.show(user ? `${result.value.name} saved.` : `${result.value.name} added.`);
  void reload();
}

const deleting = ref<User | null>(null);
const confirmOpen = ref(false);
const remove = useSubmit();
function askDelete(user: User) {
  deleting.value = user;
  remove.reset();
  confirmOpen.value = true;
}
async function confirmDelete() {
  const user = deleting.value;
  if (!user) return;
  const result = await remove.run(() => api(`/api/users/${user.id}`, { method: 'DELETE' }));
  if (!result.ok) return;
  confirmOpen.value = false;
  toast.show(`${user.name} deleted.`);
  void reload();
}
</script>

<template>
  <h1 class="sr-only">Users</h1>
  <section class="card min-w-0">
    <div class="flex flex-wrap items-end gap-3 border-b border-slate-200 p-4">
      <div class="min-w-48 flex-1">
        <label for="user-search" class="mb-1.5 block text-sm font-medium text-slate-700">Search</label>
        <input id="user-search" v-model="search" type="search" class="field" placeholder="Name or email" />
      </div>
      <div>
        <label for="user-role" class="mb-1.5 block text-sm font-medium text-slate-700">Role</label>
        <select id="user-role" v-model="role" class="field">
          <option value="">All</option>
          <option value="ADMIN">Admin</option>
          <option value="USER">Game user</option>
        </select>
      </div>
      <div>
        <label for="user-status" class="mb-1.5 block text-sm font-medium text-slate-700">Status</label>
        <select id="user-status" v-model="status" class="field">
          <option value="">All</option>
          <option value="ACTIVE">Active</option>
          <option value="INACTIVE">Inactive</option>
        </select>
      </div>
      <button type="button" class="btn-primary" @click="openForm(null)"><i class="fa-solid fa-plus" aria-hidden="true"></i>Add user</button>
    </div>
    <div class="relative overflow-x-auto">
      <table class="w-full text-sm">
        <thead class="bg-slate-50">
          <tr>
            <th scope="col" class="th">Name</th>
            <th scope="col" class="th hidden sm:table-cell">Email</th>
            <th scope="col" class="th">Role</th>
            <th scope="col" class="th">Status</th>
            <th scope="col" class="th hidden lg:table-cell">Email verified</th>
            <th scope="col" class="th hidden lg:table-cell">Google</th>
            <th scope="col" class="th hidden md:table-cell">Added</th>
            <th scope="col" class="th"><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <tr v-for="user in data?.items" :key="user.id" class="hover:bg-slate-50">
            <td class="td font-medium text-slate-900">{{ user.name }}<span v-if="user.id === session.user?.id" class="ml-1 text-xs font-normal text-slate-500">(you)</span></td>
            <td class="td hidden sm:table-cell">{{ user.email }}</td>
            <td class="td">{{ user.role === 'ADMIN' ? 'Admin' : 'Game user' }}</td>
            <td class="td">
              <span
                class="rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset"
                :class="user.status === 'ACTIVE' ? 'bg-emerald-50 text-emerald-800 ring-emerald-200' : 'bg-slate-100 text-slate-700 ring-slate-300'"
              >{{ user.status === 'ACTIVE' ? 'Active' : 'Inactive' }}</span>
            </td>
            <td class="td hidden lg:table-cell">{{ user.emailVerifiedAt ? formatDate(user.emailVerifiedAt) : 'Not yet' }}</td>
            <td class="td hidden lg:table-cell">{{ user.oauthAccounts.some((a) => a.provider === 'google') ? 'Linked' : '-' }}</td>
            <td class="td hidden md:table-cell">{{ formatDate(user.createdAt) }}</td>
            <td class="td whitespace-nowrap text-right">
              <button type="button" class="icon-btn" :aria-label="`Edit ${user.name}`" @click="openForm(user)"><i class="fa-solid fa-pen" aria-hidden="true"></i></button>
              <button v-if="user.id !== session.user?.id" type="button" class="icon-btn hover:text-rose-700" :aria-label="`Delete ${user.name}`" @click="askDelete(user)"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
            </td>
          </tr>
        </tbody>
      </table>
      <LoadState :loading="loading" :error="error" :empty="!data?.items.length" empty-text="No users found." />
    </div>
    <PaginationBar v-if="data" v-model="page" :pages="data.pages" :total="data.total" label="users" />
  </section>
  <p class="text-xs text-slate-600">Only active admins can sign in to this panel. Game users sign in to the game with a verified email (password or Google).</p>

  <ModalDialog v-model:open="formOpen" :title="editing ? `Edit ${editing.name}` : 'Add user'" @submit="submit">
    <FormMessage :message="save.message.value" />
    <FormField v-model="form.name" label="Name" autocomplete="off" :error="save.errors.value['name']" required />
    <FormField
      v-model="form.email"
      label="Email"
      type="email"
      autocomplete="off"
      :hint="editing ? 'A new email also unlinks Google sign-in.' : undefined"
      :error="save.errors.value['email']"
      required
    />
    <div class="grid gap-4 sm:grid-cols-2">
      <FormField label="Role" :error="save.errors.value['role']">
        <template #default="{ id }">
          <select :id="id" v-model="form.role" class="field">
            <option value="ADMIN">Admin</option>
            <option value="USER">Game user (no admin access)</option>
          </select>
        </template>
      </FormField>
      <FormField label="Status" :error="save.errors.value['status']">
        <template #default="{ id }">
          <select :id="id" v-model="form.status" class="field">
            <option value="ACTIVE">Active</option>
            <option value="INACTIVE">Inactive</option>
          </select>
        </template>
      </FormField>
    </div>
    <FormField
      v-model="form.password"
      label="Password"
      type="password"
      autocomplete="new-password"
      :hint="editing ? 'Leave blank to keep the current password. A new password, email, role or status signs the user out everywhere.' : 'At least 10 characters, with a number, a capital and a lowercase letter, and a special character.'"
      :error="save.errors.value['password']"
    />
    <template #actions>
      <button type="submit" class="btn-primary" :disabled="save.saving.value">Save user</button>
    </template>
  </ModalDialog>

  <ConfirmDialog
    v-model:open="confirmOpen"
    :title="`Delete ${deleting?.name ?? 'user'}?`"
    message="This can't be undone. To keep the record, set the user to inactive instead."
    :busy="remove.saving.value"
    :error="remove.message.value"
    @confirm="confirmDelete"
  />
</template>
