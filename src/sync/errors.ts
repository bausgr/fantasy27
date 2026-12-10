import { z } from 'zod';

export interface SyncFailure {
  /** What failed, e.g. "game E2026_12" or "club IST roster". */
  item: string;
  message: string;
}

/** One readable line (or block, for Zod) for logs. */
export function describeError(error: unknown): string {
  if (error instanceof z.ZodError) return `unexpected API response shape:\n${z.prettifyError(error)}`;
  if (error instanceof Error) return error.message;
  return String(error);
}
