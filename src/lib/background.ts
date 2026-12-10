import { waitUntil } from '@vercel/functions';

/**
 * Runs work after the response is sent. Used by the "always 202" account routes, so the answer takes the
 * same time whether or not the email has an account. On Vercel waitUntil keeps the function alive until
 * the task ends; elsewhere it is a plain promise. Errors are logged, never thrown.
 */
export function runInBackground(label: string, task: () => Promise<unknown>): Promise<void> {
  const promise = Promise.resolve()
    .then(task)
    .then(
      () => undefined,
      (err: unknown) => {
        console.error(`${label} failed:`, err instanceof Error ? err.message : err);
      },
    );
  if (process.env.VERCEL) waitUntil(promise);
  return promise;
}
