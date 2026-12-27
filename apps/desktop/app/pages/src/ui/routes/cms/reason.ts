import { useI18n } from '../../i18n';
import { NotDone } from './calls';

/** Why something was not done, in the words of the page. */
export function useReason() {
  const { t } = useI18n();
  return (error: unknown) =>
    t(`cms.why.${error instanceof NotDone ? error.why : 'failed'}`);
}
