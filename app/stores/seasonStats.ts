import { defineStore } from 'pinia';
import { ref, shallowRef } from 'vue';
import { STATS_PAYLOAD_VERSION, type SeasonStats } from '@shared/stats';
import { apiRevalidate } from '~/composables/useApi';
import { indexStats, type StatsIndex } from '~/utils/stats';

/** How long a loaded copy is used without asking the server again (the server caches it 10 minutes). */
export const STATS_FRESH_MS = 60_000;

/**
 * The season stats payload for Stats, Schedule and Lineups: loaded once in the browser, kept while the player moves
 * between pages, and revalidated by ETag (a 304 keeps the copy). Held in shallow refs: thousands of plain number
 * arrays don't need deep reactivity.
 */
export const useSeasonStatsStore = defineStore('seasonStats', () => {
  const stats = shallowRef<StatsIndex | null>(null);
  const error = ref('');
  const loading = ref(false);
  let etag: string | null = null;
  let checkedAt = 0;
  let pending: Promise<StatsIndex | null> | undefined;

  function load(force = false): Promise<StatsIndex | null> {
    if (stats.value && !force && Date.now() - checkedAt < STATS_FRESH_MS) return Promise.resolve(stats.value);
    pending ??= (async () => {
      loading.value = true;
      try {
        const res = await apiRevalidate<SeasonStats>('/api/public/stats/season', stats.value ? etag : null);
        checkedAt = Date.now();
        if (res) {
          if (res.data.version !== STATS_PAYLOAD_VERSION) throw new Error('The stats have changed. Reload the page.');
          stats.value = indexStats(res.data);
          etag = res.etag;
        }
        error.value = '';
      } catch (err) {
        error.value = err instanceof Error ? err.message : 'The stats could not be loaded.';
      } finally {
        loading.value = false;
        pending = undefined;
      }
      return stats.value;
    })();
    return pending;
  }

  return { stats, error, loading, load };
});
