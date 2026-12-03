import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { type Dispatch, type SetStateAction, useEffect } from 'react';
import type { CallState } from '../lib/call-state';
import { useMiraHearingTimeout } from './use-mira-hearing-timeout';

export function useMiraActivityFeedback(
  state: CallState,
  setState: Dispatch<SetStateAction<CallState>>
) {
  const t = useTranslations('meet.call');
  const turnId = state.miraSpokenMissedId;
  useMiraHearingTimeout(state.miraVoice, setState);
  useEffect(() => {
    if (!turnId) return;
    toast.info(t('miraSuggest.spoken_missed'), { id: turnId });
    setState((current) => {
      if (current.miraSpokenMissedId !== turnId) return current;
      const { miraSpokenMissedId: _, ...rest } = current;
      return rest;
    });
  }, [setState, t, turnId]);
}
