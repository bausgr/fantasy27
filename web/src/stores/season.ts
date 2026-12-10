import { defineStore } from 'pinia';
import { ref, watch } from 'vue';
import { api } from '@/api/client';

const STORAGE_KEY = 'fantasy27.season';
export const DEFAULT_SEASON = 'E2026';

/** The season picked in the top bar; every season-aware page filters by it. */
export const useSeasonStore = defineStore('season', () => {
  const seasons = ref<string[]>([]);
  const current = ref(localStorage.getItem(STORAGE_KEY) ?? DEFAULT_SEASON);
  let loaded = false;

  async function load() {
    if (loaded) return;
    loaded = true;
    try {
      seasons.value = await api<string[]>('/api/seasons');
    } catch {
      seasons.value = [];
    }
    if (!seasons.value.includes(current.value)) {
      if (seasons.value[0]) current.value = seasons.value[0];
      else seasons.value = [current.value];
    }
  }

  watch(current, (value) => localStorage.setItem(STORAGE_KEY, value));

  return { seasons, current, load };
});
