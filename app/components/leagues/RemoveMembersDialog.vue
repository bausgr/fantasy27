<!-- The owner removes teams: a searchable list (a league can have thousands), then a yes for each one. -->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useTemplateRef, watch } from 'vue';
import type { LeagueStanding, LeagueView } from '@shared/leagues';
import FormAlert from '~/components/FormAlert.vue';
import TeamCrest from '~/components/home/TeamCrest.vue';
import { apiRequest } from '~/composables/useApi';
import { messageOf } from '~/utils/leagues';
import LeagueDialog from './LeagueDialog.vue';
import LeaguePager from './LeaguePager.vue';

const props = defineProps<{ leagueId: number; ownMemberId: number }>();
const emit = defineEmits<{ removed: [] }>();
const frame = useTemplateRef<InstanceType<typeof LeagueDialog>>('frame');
const data = shallowRef<LeagueView | null>(null);
const target = ref<LeagueStanding | null>(null);
const query = ref('');
const page = ref(1);
const error = ref('');
const message = ref('');
const busy = ref(false);
const others = computed(() => data.value?.items.filter((m) => m.memberId !== props.ownMemberId) ?? []);
let latest = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

async function load() {
  const request = ++latest;
  const params = new URLSearchParams({ signedIn: 'true', page: String(page.value) });
  if (query.value.trim()) params.set('q', query.value.trim());
  try {
    const next = await apiRequest<LeagueView>(`/api/leagues/${props.leagueId}?${params}`);
    if (request === latest) data.value = next;
  } catch (err) {
    if (request === latest) error.value = messageOf(err);
  }
}
function open() {
  data.value = target.value = null;
  query.value = error.value = message.value = '';
  page.value = 1;
  frame.value?.open();
  void load();
}
defineExpose({ open });

function onSearch() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    page.value = 1;
    void load();
  }, 300);
}
onBeforeUnmount(() => clearTimeout(timer));

/** The list and the question take each other's place: the focus goes along. */
watch(target, async (now) => {
  await nextTick();
  document.getElementById(now ? 'remove-back' : 'remove-q')?.focus();
});

function ask(m: LeagueStanding) {
  error.value = message.value = '';
  target.value = m;
}
async function remove() {
  const m = target.value;
  if (!m) return;
  error.value = '';
  busy.value = true;
  try {
    await apiRequest(`/api/leagues/${props.leagueId}/members/${m.memberId}`, { method: 'DELETE' });
    message.value = `${m.name} was removed.`;
    target.value = null;
    emit('removed');
    if (others.value.length === 1 && page.value > 1) page.value--;
    await load();
  } catch (err) {
    error.value = messageOf(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <LeagueDialog ref="frame" :title="target ? `Remove ${target.name}?` : 'Remove participants'">
    <p role="status" class="text-sm font-semibold empty:hidden">{{ message }}</p>
    <FormAlert :message="error" />
    <template v-if="target">
      <p>The team leaves the league and can't join it again.</p>
      <div class="flex flex-wrap justify-end gap-3 mt-1">
        <button id="remove-back" type="button" class="btn btn-ghost rounded-lg" @click="target = null">Back</button>
        <button type="button" class="btn btn-danger rounded-lg" :disabled="busy" @click="remove">Remove team</button>
      </div>
    </template>
    <template v-else>
      <p class="text-(--muted)">A removed team can't join this league again.</p>
      <div>
        <label class="sr-only" for="remove-q">Search teams or managers</label>
        <input id="remove-q" v-model="query" type="search" class="field rounded-lg" placeholder="Search teams or managers" maxlength="30" autocomplete="off" @input="onSearch" />
      </div>
      <p v-if="!data && !error" role="status" class="text-(--muted)">Loading the teams…</p>
      <p v-else-if="data && !others.length" class="text-(--muted)">{{ query.trim() ? 'No other team matches.' : 'No other teams yet.' }}</p>
      <ul v-else class="divide-y divide-(--line) border-y border-(--line)">
        <li v-for="m in others" :key="m.memberId" class="flex items-center gap-3 py-2">
          <TeamCrest size="w-8 h-8" :code="m.favouriteTeamTag ?? ''" :url="m.crestUrl" />
          <span class="min-w-0 flex-1">
            <span class="block display font-bold text-lg leading-tight truncate">{{ m.name }}</span>
            <span class="block text-xs text-(--muted) truncate">{{ m.ownerName }}</span>
          </span>
          <button type="button" class="btn btn-ghost rounded-lg" :aria-label="`Remove ${m.name}`" @click="ask(m)">Remove</button>
        </li>
      </ul>
      <LeaguePager v-if="data" v-model="page" :info="data" things="teams" @update:model-value="load" />
      <div class="flex justify-end mt-1"><button type="button" class="btn btn-ghost rounded-lg" @click="frame?.close()">Close</button></div>
    </template>
  </LeagueDialog>
</template>
