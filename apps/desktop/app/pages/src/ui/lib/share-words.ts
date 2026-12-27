import type { ReadShare } from '../../mind/read-share';
import { useI18n } from '../i18n';

/** "first 20,000 of 85,000 characters", or without the second number while nobody counted all of it. */
export function useShareWords() {
  const { t, language } = useI18n();
  const count = (n: number) => n.toLocaleString(language);
  return ({ read, total }: ReadShare) => total === null ? t('share.first', { n: count(read) }) : t('share.firstOf', { n: count(read), all: count(total) });
}
