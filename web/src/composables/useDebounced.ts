import { customRef, type Ref, watch } from 'vue';

/** A ref that follows `source` after `delay` ms of quiet (for search boxes). */
export function useDebounced<T>(source: Ref<T>, delay = 300): Readonly<Ref<T>> {
  let value = source.value;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return customRef((track, trigger) => {
    watch(source, (next) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        value = next;
        trigger();
      }, delay);
    });
    return {
      get() {
        track();
        return value;
      },
      set() {},
    };
  });
}
