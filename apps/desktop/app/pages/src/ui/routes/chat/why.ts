import { ApiError } from '../../api';
import { useI18n } from '../../i18n';
import { en } from '../../app/texts/chat';

type Why = Extract<keyof typeof en, `chat.app.why.${string}`>;
const isWhy = (key: string): key is Why => Object.hasOwn(en, key);

/** Says a code of the app in words. Those that only Chat has come first. */
export function useWhy() {
  const { t, errorMessage } = useI18n();
  return (error: unknown) => {
    const key = error instanceof ApiError ? `chat.app.why.${error.code}` : '';
    return isWhy(key) ? t(key) : errorMessage(error);
  };
}

/** An engine that isn't there yet says nothing about the chats, so it is no alarm. */
export const isWaiting = (error: unknown) =>
  error instanceof ApiError && error.code === 'offline';

/** Why chats couldn't be read. */
export function useUnread() {
  const { t } = useI18n();
  const why = useWhy();
  return (error: unknown) =>
    isWaiting(error) ? why(error) : t('chat.app.loadFailed', { why: why(error) });
}
