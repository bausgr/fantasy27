import { render } from '@testing-library/vue';
import { delay, http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick, ref } from 'vue';
import { useList } from '@/composables/useList';
import { server } from './setup';
import { url } from './helpers';

type Row = { id: number };
const pageOf = (items: Row[], page: number, pages: number) => ({ items, total: items.length, page, pageSize: 20, pages });

/** Mounts useList in a bare component and hands back its state. */
function mountList(filters: () => Record<string, string>) {
  let list!: ReturnType<typeof useList<Row>>;
  render(
    defineComponent({
      setup() {
        list = useList<Row>('/api/things', filters);
        return () => h('div');
      },
    }),
  );
  return list;
}

describe('useList', () => {
  it('loads page 1 with the filters and page size', async () => {
    const seen: URLSearchParams[] = [];
    server.use(
      http.get(url('/api/things'), ({ request }) => {
        seen.push(new URL(request.url).searchParams);
        return HttpResponse.json(pageOf([{ id: 1 }], 1, 1));
      }),
    );
    const list = mountList(() => ({ search: 'abc' }));
    await vi.waitFor(() => expect(list.data.value?.items).toEqual([{ id: 1 }]));
    expect(Object.fromEntries(seen[0]!)).toEqual({ search: 'abc', page: '1', pageSize: '20' });
    expect(list.loading.value).toBe(false);
  });

  it('goes back to page 1 when a filter changes', async () => {
    const pages: string[] = [];
    server.use(
      http.get(url('/api/things'), ({ request }) => {
        const page = new URL(request.url).searchParams.get('page')!;
        pages.push(page);
        return HttpResponse.json(pageOf([{ id: Number(page) }], Number(page), 3));
      }),
    );
    const search = ref('');
    const list = mountList(() => ({ search: search.value }));
    await vi.waitFor(() => expect(list.data.value?.page).toBe(1));
    list.page.value = 3;
    await vi.waitFor(() => expect(list.data.value?.page).toBe(3));
    search.value = 'x';
    await vi.waitFor(() => expect(list.data.value?.page).toBe(1));
    expect(pages).toEqual(['1', '3', '1']);
  });

  it('steps back a page after the last row of the last page is deleted', async () => {
    server.use(
      http.get(url('/api/things'), ({ request }) => {
        const page = Number(new URL(request.url).searchParams.get('page'));
        // Two pages left after a delete emptied page 3.
        return HttpResponse.json(page === 3 ? pageOf([], 3, 2) : pageOf([{ id: page }], page, 2));
      }),
    );
    const list = mountList(() => ({}));
    await vi.waitFor(() => expect(list.data.value).not.toBeNull());
    list.page.value = 3;
    await vi.waitFor(() => expect(list.page.value).toBe(2));
    await vi.waitFor(() => expect(list.data.value?.items).toEqual([{ id: 2 }]));
  });

  it('ignores a slow, outdated response', async () => {
    server.use(
      http.get(url('/api/things'), async ({ request }) => {
        const search = new URL(request.url).searchParams.get('search');
        if (search === 'old') await delay(80);
        return HttpResponse.json(pageOf([{ id: search === 'old' ? 1 : 2 }], 1, 1));
      }),
    );
    const search = ref('old');
    const list = mountList(() => ({ search: search.value }));
    await nextTick();
    search.value = 'new';
    await vi.waitFor(() => expect(list.data.value?.items).toEqual([{ id: 2 }]));
    await delay(120);
    expect(list.data.value?.items).toEqual([{ id: 2 }]);
  });

  it('exposes a load error instead of showing it', async () => {
    server.use(http.get(url('/api/things'), () => HttpResponse.json({ error: 'Invalid filters.' }, { status: 400 })));
    const list = mountList(() => ({}));
    await vi.waitFor(() => expect(list.error.value).toBe('Invalid filters.'));
    expect(list.data.value).toBeNull();
  });
});
