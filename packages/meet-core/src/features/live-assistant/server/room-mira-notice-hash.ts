import 'server-only';
import { getTranslations } from 'next-intl/server';
import { MeetCallAccessError } from '../../call/lib/call-access';
import { miraConfirmationLocale } from '../account-confirmation';
import { hashMiraNotice } from '../mira-notice-hash';
import { miraChoiceNoticeText, type MiraNoticeMode } from '../mira-notice-text';

const noticeRequired = () =>
  new MeetCallAccessError(
    409,
    'The Mira notice changed; review it and try again',
    'mira_notice_required'
  );

/**
 * A room Mira on counts only under the full notice the participant was
 * shown: the server rebuilds that text in the claimed locale and mode (the
 * tick box notice, or the room notice with every About Mira line in the
 * account flow, assessment disclosure included) and compares its SHA-256
 * with the hash the browser sent. Any other text, locale or mode is refused
 * before the room changes.
 */
export async function requireMiraChoiceNotice(
  input: { textHash: string; locale: string; noticeMode?: MiraNoticeMode },
  accountFlow: boolean
) {
  const locale = miraConfirmationLocale.safeParse(input.locale);
  if (!locale.success) throw noticeRequired();
  const t = await getTranslations({
    locale: locale.data,
    namespace: 'meet.mira_consent',
  });
  let text: string;
  try {
    text = miraChoiceNoticeText(
      (key) => {
        const line = t(key);
        // A missing message falls back to its key path; never hash that.
        if (
          !line?.trim() ||
          line === key ||
          line === `meet.mira_consent.${key}`
        )
          throw new Error('missing notice text');
        return line;
      },
      { mode: input.noticeMode ?? 'room', accountFlow }
    );
  } catch {
    throw noticeRequired();
  }
  if (input.textHash !== (await hashMiraNotice(text))) throw noticeRequired();
}
