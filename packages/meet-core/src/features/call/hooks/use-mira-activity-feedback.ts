import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';

export function useMiraActivityFeedback(
  turnId: string | undefined,
  onShown: ((turnId: string) => void) | undefined
) {
  const t = useTranslations('meet.call');
  useEffect(() => {
    if (!turnId) return;
    toast.info(t('miraSuggest.spoken_missed'), { id: turnId });
    onShown?.(turnId);
  }, [onShown, t, turnId]);
}
