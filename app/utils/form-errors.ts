import type { z } from 'zod';

/** One message per field (the first), keyed by field name. */
export type FieldErrors = Record<string, string>;

/** Zod issues → the first message per top-level field. */
export function zodFieldErrors(error: z.ZodError): FieldErrors {
  const out: FieldErrors = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? 'form');
    out[key] ??= issue.message;
  }
  return out;
}

/** The API's `fields` (arrays of messages) → the first message per field. */
export function apiFieldErrors(fields: Record<string, string[] | undefined>): FieldErrors {
  const out: FieldErrors = {};
  for (const [key, messages] of Object.entries(fields)) {
    if (messages?.[0]) out[key] = messages[0];
  }
  return out;
}

/** "Fix the highlighted field." / "Fix the 3 highlighted fields." */
export function errorSummary(errors: FieldErrors): string {
  const count = Object.keys(errors).length;
  return count === 1 ? 'Fix the highlighted field.' : `Fix the ${count} highlighted fields.`;
}

/** Moves focus to the first invalid control in `root` (after Vue has rendered the errors). */
export function focusFirstInvalid(root: HTMLElement | null | undefined) {
  root?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
}
