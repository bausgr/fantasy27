// One way to send account emails. With BREVO_API_KEY: Brevo's transactional API over fetch (no SDK).
// Without it: development and tests write the email (with its link) to the server log; production refuses to start.
import { renderEmail, type EmailTemplate } from './templates.js';

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';
const TIMEOUT_MS = 10_000;
const RETRIES = 2;

export type SendEmailInput = { to: string } & EmailTemplate;

/**
 * - sent: Brevo took it (or, in development without Brevo, it was printed).
 * - refused: Brevo rejected a value in this email, most likely the address; trying again won't help. A bad
 *   sender (MAIL_FROM) may get the same answer, so when every email is refused, suspect the configuration.
 * - failed: anything else (Brevo down, rate limit, API key, credits); the same email may go out later.
 */
export type SendEmailResult = 'sent' | 'refused' | 'failed';

export interface EmailEnv {
  BREVO_API_KEY?: string;
  MAIL_FROM?: string;
  MAIL_FROM_NAME?: string;
  NODE_ENV?: string;
  VERCEL?: string;
}

const isProduction = (env: EmailEnv) => env.NODE_ENV === 'production' || Boolean(env.VERCEL);

/** Throws when production has no way to send email. Called once at startup (createApp). */
export function assertEmailConfig(env: EmailEnv = process.env): void {
  if (!isProduction(env)) return;
  if (!env.BREVO_API_KEY) throw new Error('BREVO_API_KEY is not set. Account emails cannot be sent in production without it.');
  if (!env.MAIL_FROM) throw new Error('MAIL_FROM is not set (the sender address verified in Brevo).');
}

/** Hides most of an address in logs: chris@example.com → c***@example.com. */
export function maskEmail(email: string): string {
  const at = email.indexOf('@');
  return at > 0 ? `${email[0]}***${email.slice(at)}` : '***';
}

/** Whether Brevo's answer is "a value in the request is invalid" (its 400s also cover credits and account problems). */
async function isInvalidParameter(res: Response): Promise<boolean> {
  if (res.status !== 400) return false;
  const json = (await res.json().catch(() => null)) as { code?: unknown } | null;
  return json?.code === 'invalid_parameter';
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Sends an account email. Never throws: a failure is logged (without the link or token) and the
 * request carries on, so responses look the same whether or not an email went out. Resolves to the outcome, for
 * callers that retry, like the Round reminders.
 */
export async function sendEmail(input: SendEmailInput, env: EmailEnv = process.env, fetchImpl: typeof fetch = fetch): Promise<SendEmailResult> {
  const rendered = renderEmail(input);
  if (!env.BREVO_API_KEY) {
    if (isProduction(env)) {
      console.error(`Email "${input.template}" to ${maskEmail(input.to)} not sent: BREVO_API_KEY is missing.`);
      return 'failed';
    }
    // Development only: the full email, so the link can be opened from the terminal.
    console.info(`\n--- Email (not sent: no BREVO_API_KEY) ---\nTo: ${input.to}\nSubject: ${rendered.subject}\n\n${rendered.text}\n------------------------------------------\n`);
    return 'sent';
  }

  const body = JSON.stringify({
    sender: { email: env.MAIL_FROM, name: env.MAIL_FROM_NAME || 'Fantasy Land' },
    to: [{ email: input.to }],
    subject: rendered.subject,
    htmlContent: rendered.html,
  });
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    try {
      const res = await fetchImpl(BREVO_URL, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json', 'api-key': env.BREVO_API_KEY },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.ok) {
        const json = (await res.json().catch(() => ({}))) as { messageId?: string };
        console.info(`Email "${input.template}" to ${maskEmail(input.to)} sent (${json.messageId ?? 'no message id'}).`);
        return 'sent';
      }
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt === RETRIES) {
        const refused = await isInvalidParameter(res);
        console.error(`Email "${input.template}" to ${maskEmail(input.to)} failed: Brevo answered ${res.status}${refused ? ' (invalid_parameter)' : ''}.`);
        return refused ? 'refused' : 'failed';
      }
    } catch (err) {
      if (attempt === RETRIES) {
        console.error(`Email "${input.template}" to ${maskEmail(input.to)} failed: ${(err as Error).name}.`);
        return 'failed';
      }
    }
    await sleep(500 * 2 ** attempt);
  }
  return 'failed';
}
