import type { Entry } from '../../../studio/types';
import { useI18n } from '../../i18n';
import { useDates } from '../date-text';
import { attribution } from './attribution';

/** Who added and last changed an entry, and when, in words. */
export function useAttribution() {
  const { t } = useI18n();
  const dates = useDates();
  return (item: Entry) => attribution(item).map(({ key, at }) => t(key, { date: dates.full(at, 'minutes') })).join(' · ');
}
