import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ShieldAlert } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import type { VisionState } from '../../../../../src/shared/vision/calls';
import { EmptyState } from '../../components/empty-state';
import { useI18n } from '../../i18n';
import { showDate } from '../../lib/dates';
import { itemsKey } from '../../office/calls';
import { useWhy } from '../../office/item-page';
import { goBack, startNew, stateKey, trashKey } from './calls';

/** The newest copies. The oldest ones help nobody who has a newer one. */
const SHOWN = 4;

/** Why the boards can't be opened, and what the person can do about it. */
export function Trouble({
  state,
  onAgain,
}: {
  state: Exclude<VisionState, { is: 'ready' }>;
  onAgain: () => void;
}) {
  const { t, language } = useI18n();
  const reason = useWhy();
  const client = useQueryClient();
  const { mutate, isPending } = useMutation({
    mutationFn: (run: () => Promise<VisionState>) => run(),
    onError: (error) => void toast.error(reason(error)),
    onSettled: () => {
      for (const queryKey of [stateKey, trashKey, itemsKey('vision')])
        void client.invalidateQueries({ queryKey });
    },
  });
  const earlier = state.is === 'closed' ? [] : state.earlier.slice(0, SHOWN);
  const mayStartNew = state.is !== 'closed' && state.mayStartNew;
  return (
    <div className="mx-auto w-full max-w-lg space-y-3 overflow-y-auto p-6">
      <EmptyState
        page
        icon={ShieldAlert}
        title={t('vision.trouble')}
        hint={t(`vision.trouble.${state.is}`)}
      >
        {earlier.map((one) => (
          <Button
            key={`${one.from} ${one.number}`}
            disabled={isPending}
            onClick={() => mutate(() => goBack(one))}
          >
            {t('vision.copy', {
              date: one.changed
                ? showDate(one.changed, language, 'minutes')
                : '–',
              count: one.entries,
            })}
          </Button>
        ))}
        {state.is !== 'closed' && (
          <Button variant="outline" disabled={isPending} onClick={onAgain}>
            {t('app.retry')}
          </Button>
        )}
        {mayStartNew && (
          <Button
            variant="ghost"
            disabled={isPending}
            onClick={() => mutate(startNew)}
          >
            {t('vision.copyNew')}
          </Button>
        )}
      </EmptyState>
      {mayStartNew && (
        <p className="text-center text-muted-foreground text-xs">
          {t('vision.copyNewHint')}
        </p>
      )}
    </div>
  );
}
