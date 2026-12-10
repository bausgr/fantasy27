/** Form state for text inputs: every value as a string ('' for null). The API turns '' back into null. */
export function textForm<K extends string>(source: Partial<Record<K, unknown>> | null | undefined, keys: readonly K[]) {
  return Object.fromEntries(keys.map((key) => [key, source?.[key] == null ? '' : String(source[key])])) as Record<K, string>;
}
