import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { toast } from '@tuturuuu/ui/sonner';
import { useRef } from 'react';
import { useI18n } from '../../i18n';
import { addForm } from './calls';
import { type Draft, toKept, type Words } from './draft';
import { NotDone } from './not-done';
import { refreshOf } from './refresh';

/** What the list in the column and the page beside it both do. */
export function useForms() {
  const { t } = useI18n();
  const refresh = refreshOf(useQueryClient());
  const { history } = useRouter();
  const making = useRef(false);
  const words: Words = {
    section: t('forms.firstSection'),
    option: t('forms.choice'),
    done: t('forms.start.done'),
    thanks: t('forms.start.thanks'),
    textBlock: t('forms.kind.rich_text'),
    divider: t('forms.kind.divider'),
    pageBreak: t('forms.kind.section_break'),
    npsLow: t('forms.start.npsLow'),
    npsHigh: t('forms.start.npsHigh'),
  };
  const reason = (error: unknown) =>
    t(`forms.why.${error instanceof NotDone ? error.why : 'failed'}`);
  /** Through the history and not as a plain link, so that the open form is saved first and can say no. */
  const go = (id?: string) => history.push(id ? `/forms/${id}` : '/forms');
  /** Keeps a new form and opens it. True once it is kept. */
  async function make(draft: Draft) {
    if (making.current) return false;
    making.current = true;
    try {
      const { id } = await addForm(toKept(draft));
      void refresh();
      go(id);
      return true;
    } catch (error) {
      // It may be there all the same, when the app was locked meanwhile.
      void refresh();
      toast.error(reason(error));
      return false;
    } finally {
      making.current = false;
    }
  }
  return { words, refresh, reason, go, make };
}
