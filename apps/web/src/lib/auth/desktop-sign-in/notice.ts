import { sendSystemEmail } from '@tuturuuu/email-service';
import { getTranslations } from 'next-intl/server';
import { type Channel, channels } from './channels';
import { DESKTOP_SIGN_IN_ORIGIN } from './config';
import { escapeHtml } from './page';

/** Where the person ends a session. It needs a sign-in there, and no secret. */
const DEVICES = `${DESKTOP_SIGN_IN_ORIGIN}/?settingsDialog=open&settingsTab=sessions`;

type Notice = {
  channel: Channel;
  email: string;
  locale: 'en' | 'vi';
  userAgent: string;
  userId: string;
};

const computerOf = (userAgent: string) =>
  /\bMacintosh\b/u.test(userAgent)
    ? 'mac'
    : /\bWindows NT\b/u.test(userAgent)
      ? 'windows'
      : /\bLinux\b/u.test(userAgent)
        ? 'linux'
        : 'computer';

/** The email about a new sign-in. Nothing of the request is in its words. */
export async function renderSignInNotice(
  { channel, locale, userAgent }: Omit<Notice, 'email' | 'userId'>,
  now = new Date()
) {
  const t = await getTranslations({ locale, namespace: 'desktop-sign-in' });
  const time = new Intl.DateTimeFormat(locale, {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(now);
  const subject = t('mail_subject');
  const what = t('mail_what', {
    app: channels[channel].name,
    computer: t(`mail_${computerOf(userAgent)}`),
    time: `${time} UTC`,
  });
  const [you, other, action] = [
    t('mail_you'),
    t('mail_other'),
    t('mail_action'),
  ];
  const line = (text: string) =>
    `<p style="margin:0 0 16px;font-size:15px;line-height:24px">${escapeHtml(text)}</p>`;
  return {
    subject,
    text: [what, you, other, DEVICES].join('\n\n'),
    html: `<!doctype html><html lang="${locale}"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>${escapeHtml(subject)}</title></head><body style="margin:0;padding:32px 16px;background:#fff1ee;color:#27212b;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif"><div style="max-width:480px;margin:0 auto;padding:28px;border-radius:16px;background:#ffffff"><h1 style="margin:0 0 16px;font-size:20px;line-height:28px">${escapeHtml(subject)}</h1>${line(what)}${line(you)}${line(other)}<a href="${escapeHtml(DEVICES)}" style="display:inline-block;padding:10px 20px;border-radius:20px;background:#27212b;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none">${escapeHtml(action)}</a></div></body></html>`,
  };
}

/**
 * Tells the person by email about a new session of the app, and throws when our
 * sender doesn't take it. It goes out directly: a notification could be turned
 * off, or be lost at the limit for emails. How many there can be is decided by
 * the approvals, which are few a day for each account.
 */
export async function sendSignInNotice({ email, userId, ...notice }: Notice) {
  const content = await renderSignInNotice(notice);
  const result = await sendSystemEmail({
    recipients: { to: [email] },
    content,
    source: { name: 'Tuturuuu', email: 'notifications@tuturuuu.com' },
    metadata: {
      entityType: 'desktop_sign_in',
      templateType: 'desktop-sign-in',
      userId,
    },
  });
  if (!result.success) throw new Error('sign-in email not sent');
}
