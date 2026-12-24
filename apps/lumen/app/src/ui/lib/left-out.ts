import type { useI18n } from '../i18n';
import type { Group } from './dropped-items';

/** What of a dropped folder stays out before any of it is added, in words. Its code is asked about instead. */
export function leftOut({ over, made, unfollowed }: Pick<Group, 'over' | 'made' | 'unfollowed'>, name: string, t: ReturnType<typeof useI18n>['t']) {
  return [
    ...(made ? [t('many.made', { name, n: made })] : []),
    ...(unfollowed ? [t('many.unfollowed', { name, n: unfollowed })] : []),
    ...(over ? [t('many.first', { name, n: over })] : []),
  ];
}
