import { createHash } from 'node:crypto';
import en from '../../../../../apps/meet/messages/en.json';
import vi from '../../../../../apps/meet/messages/vi.json';
import { miraChoiceNoticeText, type MiraNoticeMode } from './mira-notice-text';

/**
 * SHA-256 hex of the room Mira notice an on choice is given under, built
 * from the Meet message bundle as the browser and the Meet Worker build it.
 */
export function miraNoticeHash({
  locale = 'vi',
  mode = 'room',
  accountFlow = false,
}: {
  locale?: 'en' | 'vi';
  mode?: MiraNoticeMode;
  accountFlow?: boolean;
} = {}) {
  const strings = (locale === 'vi' ? vi : en).meet.mira_consent as Record<
    string,
    string
  >;
  const text = miraChoiceNoticeText((key) => strings[key] ?? '', {
    mode,
    accountFlow,
  });
  return createHash('sha256').update(text).digest('hex');
}
