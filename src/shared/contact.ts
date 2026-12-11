// Contact form: one set of Zod schemas for the server (authoritative) and the Nuxt form (same messages).
import { z } from 'zod';
import { emailField } from './accounts.js';

export const CONTACT_TOPICS = [
  { value: 'RULES', label: 'Rules and scoring' },
  { value: 'ACCOUNT', label: 'My account' },
  { value: 'SCORE_OR_PRICE', label: 'A wrong score or price' },
  { value: 'PRIZES', label: 'Prizes' },
  { value: 'OTHER', label: 'Something else' },
] as const;
export type ContactTopicValue = (typeof CONTACT_TOPICS)[number]['value'];

export const MESSAGE_MIN = 20;
export const MESSAGE_MAX = 2000;

const topicValues = CONTACT_TOPICS.map((t) => t.value) as [ContactTopicValue, ...ContactTopicValue[]];

/**
 * Fields every sender fills in. `leaveEmpty` is a honeypot: hidden from people, filled in by bots. Its name is one
 * browsers don't autofill (they do fill fields called "website"), so real messages aren't dropped by mistake.
 */
export const contactMessageFields = z.object({
  topic: z.enum(topicValues, { error: 'Choose a topic.' }),
  message: z
    .string({ error: `Write at least ${MESSAGE_MIN} characters.` })
    .trim()
    .min(MESSAGE_MIN, `Write at least ${MESSAGE_MIN} characters.`)
    .max(MESSAGE_MAX, `Use at most ${MESSAGE_MAX} characters.`),
  leaveEmpty: z.string().max(200).optional(),
});

/** Visitors also give a name and an email. Signed-in players use their account's. */
export const contactVisitorFields = contactMessageFields.extend({
  name: z.string({ error: 'Enter your name.' }).trim().min(1, 'Enter your name.').max(80, 'Use at most 80 characters.'),
  email: emailField,
});

export type ContactInput = z.input<typeof contactVisitorFields>;
