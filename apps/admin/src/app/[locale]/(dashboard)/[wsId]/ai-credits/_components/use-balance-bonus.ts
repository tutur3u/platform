'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useReducer } from 'react';
import { mountedFetch } from '@/lib/mounted-api';
import {
  type BonusAttempt,
  type BonusEvent,
  type BonusState,
  bonusReducer,
  bonusRequestBody,
  initialBonusState,
  readBonusErrorCode,
} from './balance-bonus-request';

function reduce(state: BonusState, event: BonusEvent) {
  return bonusReducer(state, event);
}

class BonusError extends Error {
  constructor(readonly code: string | null) {
    super('Failed to add bonus');
  }
}

/**
 * Owns every bonus attempt and the one in-flight write for the balances
 * tab, so rows can unmount without losing a request id.
 */
export function useBalanceBonus() {
  const t = useTranslations('ai-credits-admin');
  const queryClient = useQueryClient();
  const [state, dispatch] = useReducer(reduce, initialBonusState);

  const mutation = useMutation({
    mutationFn: async (request: {
      balanceId: string;
      attempt: BonusAttempt;
    }) => {
      const res = await mountedFetch('/api/v1/admin/ai-credits/balances', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          bonusRequestBody(request.balanceId, request.attempt)
        ),
      });
      if (!res.ok) throw new BonusError(await readBonusErrorCode(res));
      return res.json();
    },
    onSuccess: () => {
      dispatch({ type: 'succeeded' });
      queryClient.invalidateQueries({
        queryKey: ['admin', 'ai-credits', 'balances'],
      });
      toast.success(t('bonus_added'));
    },
    onError: (error) => {
      if (
        error instanceof BonusError &&
        error.code === 'confirmation_required'
      ) {
        dispatch({ type: 'confirmation_required' });
        return;
      }
      dispatch({ type: 'failed' });
      toast.error(t('update_failed'));
    },
  });

  const submit = () => {
    const balanceId = state.active;
    const attempt = balanceId ? state.attempts[balanceId] : undefined;
    if (!balanceId || !attempt || state.pending) return;
    dispatch({ type: 'submit' });
    mutation.mutate({ balanceId, attempt });
  };

  return { state, dispatch, submit, busy: state.pending !== null };
}
