// Account emails: subject, plain text (for the log) and simple HTML. Every user value is escaped.

export type EmailTemplate =
  | { template: 'verify'; data: { firstName: string; link: string } }
  | { template: 'already-registered'; data: { firstName: string; link: string } }
  | { template: 'reset'; data: { firstName: string; link: string } }
  | { template: 'password-changed'; data: { firstName: string; googleUnlinked?: boolean } }
  | { template: 'google-linked'; data: { firstName: string; link: string } }
  | { template: 'round-reminder'; data: { firstName: string; roundName: string; deadline: string; link: string; settingsLink: string } };

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

/** HTML-escapes a value. Braces too: Brevo evaluates {{ … }} placeholders in htmlContent. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"'{}]/g, (c) => `&#${c.charCodeAt(0)};`);
}

function layout(heading: string, paragraphs: string[], button?: { label: string; link: string }, footer?: string): string {
  const body = paragraphs.map((p) => `<p style="margin:0 0 16px">${p}</p>`).join('');
  const cta = button
    ? `<p style="margin:24px 0"><a href="${escapeHtml(button.link)}" style="background:#4cc9f0;color:#03161d;font-weight:700;padding:12px 20px;text-decoration:none;display:inline-block">${escapeHtml(button.label)}</a></p>` +
      `<p style="margin:0 0 16px;font-size:13px;color:#555">Or paste this link into your browser:<br>${escapeHtml(button.link)}</p>`
    : '';
  return `<!doctype html><html lang="en"><body style="margin:0;padding:24px;background:#eef2f4;font-family:Arial,sans-serif;color:#101214">` +
    `<div style="max-width:560px;margin:0 auto;background:#ffffff;padding:24px">` +
    `<p style="margin:0 0 16px;font-weight:700;font-size:20px">Fantasy Land</p>` +
    `<h1 style="font-size:22px;margin:0 0 16px">${escapeHtml(heading)}</h1>${body}${cta}` +
    `<p style="margin:24px 0 0;font-size:13px;color:#555">${footer ?? 'You got this email because of a Fantasy Land account action. If it wasn\'t you, you can ignore it.'}</p>` +
    `</div></body></html>`;
}

export function renderEmail(email: EmailTemplate): RenderedEmail {
  const hi = (name: string) => `Hi ${name || 'there'},`;
  switch (email.template) {
    case 'verify': {
      const { firstName, link } = email.data;
      return {
        subject: 'Verify your email for Fantasy Land',
        text: `${hi(firstName)}\n\nOpen this link within 24 hours to activate your Fantasy Land account:\n${link}\n\nIf you didn't sign up, ignore this email.`,
        html: layout('Verify your email', [escapeHtml(hi(firstName)), 'Open the link within 24 hours to activate your Fantasy Land account.'], { label: 'Verify my email', link }),
      };
    }
    case 'already-registered': {
      const { firstName, link } = email.data;
      return {
        subject: 'You already have a Fantasy Land account',
        text: `${hi(firstName)}\n\nSomeone tried to sign up with this email, but it already has an account. To sign in, use your password or Google. Forgot your password? Set a new one within 1 hour:\n${link}\n\nIf it wasn't you, ignore this email.`,
        html: layout('You already have an account', [escapeHtml(hi(firstName)), 'Someone tried to sign up with this email, but it already has an account. Sign in with your password or Google, or set a new password (the link works for 1 hour).'], { label: 'Set a new password', link }),
      };
    }
    case 'reset': {
      const { firstName, link } = email.data;
      return {
        subject: 'Reset your Fantasy Land password',
        text: `${hi(firstName)}\n\nOpen this link within 1 hour to set a new password:\n${link}\n\nIf you didn't ask for it, ignore this email; your password stays the same.`,
        html: layout('Reset your password', [escapeHtml(hi(firstName)), 'Open the link within 1 hour to set a new password. If you didn’t ask for it, ignore this email.'], { label: 'Set a new password', link }),
      };
    }
    case 'password-changed': {
      const { firstName, googleUnlinked } = email.data;
      const google = googleUnlinked ? ' Google sign-in was unlinked too: use it again, or link it on your account page.' : '';
      return {
        subject: 'Your Fantasy Land password was changed',
        text: `${hi(firstName)}\n\nYour Fantasy Land password was just changed and your other devices were signed out.${google} If this wasn't you, reset your password now and contact us.`,
        html: layout('Your password was changed', [escapeHtml(hi(firstName)), `Your Fantasy Land password was just changed and your other devices were signed out.${google} If this wasn’t you, reset your password now and contact us.`]),
      };
    }
    case 'google-linked': {
      const { firstName, link } = email.data;
      return {
        subject: 'Google sign-in was added to your Fantasy Land account',
        text: `${hi(firstName)}\n\nYou can now sign in to Fantasy Land with the Google account for this email address.\n\nIf this wasn't you, unlink Google on your account page, change your password and contact us:\n${link}`,
        html: layout(
          'Google sign-in was added',
          [escapeHtml(hi(firstName)), 'You can now sign in to Fantasy Land with the Google account for this email address. If this wasn’t you, unlink Google on your account page, change your password and contact us.'],
          { label: 'My account', link },
        ),
      };
    }
    case 'round-reminder': {
      const { firstName, roundName, deadline, link, settingsLink } = email.data;
      return {
        subject: `${roundName} locks soon: check your Fantasy Land team`,
        text: `${hi(firstName)}\n\n${roundName} locks on ${deadline}. Make your trades and pick your captain before then:\n${link}\n\nYou get this email because Round reminders are on. Switch them off on your account page:\n${settingsLink}`,
        html: layout(
          `${roundName} locks soon`,
          [escapeHtml(hi(firstName)), `${escapeHtml(roundName)} locks on ${escapeHtml(deadline)}. Make your trades and pick your captain before then.`],
          { label: 'Check my team', link },
          `You get this email because Round reminders are on. <a href="${escapeHtml(settingsLink)}" style="color:#555">Switch them off</a> on your account page.`,
        ),
      };
    }
  }
}
