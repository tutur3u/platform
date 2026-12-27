import { useMutation } from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import type { Apply, Undo } from '../../guidance/types';
import type { NextStep } from '../../mind/types';
import { api } from '../api';
import { sayKept } from '../components/undo-kept';
import { useI18n } from '../i18n';
import { useMindAction, useMindChanged } from '../mind-api';

/** Acts on one step from Home. Dated work goes through the guidance of its record, so both agree on what was answered. */
export function useStepActions() {
  const { t, errorMessage } = useI18n();
  const changed = useMindChanged();
  const action = useMindAction();
  const send = useMutation({
    mutationFn: ({ id, path, body }: { id: string; path: 'apply' | 'undo' | 'dismiss'; body: unknown }) =>
      api<{ undo?: Undo | null }>(`/api/records/${id}/guidance/${path}`, { method: 'POST', body }),
    onError: (error, { id, path, body }) => {
      if (!sayKept(error, (keep) => send.mutate({ id, path, body: { ...body as Undo, keep } }, { onSuccess: () => toast.success(t('undoKept.partly')) }))) toast.error(errorMessage(error));
    },
    onSettled: changed,
  });
  const put = (key: string, restore: boolean, onSuccess?: () => void) => action.mutate({ path: 'steps', body: { key, restore } }, { onSuccess });
  return {
    busy: send.isPending || action.isPending,
    apply: (id: string, body: Apply, done: string) => send.mutate({ id, path: 'apply', body }, {
      onSuccess: ({ undo }) => toast.success(done, undo ? { action: { label: t('app.undo'), onClick: () => send.mutate({ id, path: 'undo', body: undo }, { onSuccess: () => toast.success(t('mind.undone')) }) } } : undefined),
    }),
    dismiss: (step: NextStep) => {
      const { fact, record } = step;
      const hide = (restore: boolean, onSuccess?: () => void) => fact && record
        ? send.mutate({ id: record.id, path: 'dismiss', body: { keys: [fact.key], restore } }, { onSuccess })
        : put(step.key, restore, onSuccess);
      hide(false, () => toast(t('mind.later'), { action: { label: t('mind.undo'), onClick: () => hide(true) } }));
    },
    /** A question of the summary. It does not come back. */
    dismissQuestion: (question: string) => put(`question:${question}`, false, () =>
      toast(t('home.questionGone'), { action: { label: t('mind.undo'), onClick: () => put(`question:${question}`, true) } })),
  };
}
