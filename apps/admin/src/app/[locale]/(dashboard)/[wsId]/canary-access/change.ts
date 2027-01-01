import { useMutation, useQueryClient } from '@tanstack/react-query';
import { InternalApiError } from '@tuturuuu/internal-api';
import {
  type CanaryAccessChange,
  changeCanaryAccess,
} from '@tuturuuu/internal-api/infrastructure';
import { useState } from 'react';

export const CANARY_ACCESS_QUERY_KEY = [
  'infrastructure',
  'canary-access',
] as const;

const DAY = 86_400_000;

/** A day such as "2027-01-31", in UTC like the end of every invitation. */
export const dayAfter = (now: number, days: number) =>
  new Date(now + days * DAY).toISOString().slice(0, 10);

/** The first and the last day on which a new invitation can end. */
export const dayLimits = (now: number) => ({
  first: dayAfter(now, 1),
  last: dayAfter(now, 365),
});

const KNOWN = [
  'already_invited',
  'forbidden',
  'invalid',
  'second_step',
] as const;

/** `unsure`: nobody can say whether the change happened. */
export function changeError(error: unknown) {
  const code = error instanceof InternalApiError ? error.code : undefined;
  return KNOWN.find((known) => known === code) ?? 'unsure';
}

export function useCanaryChange(onSuccess: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (change: CanaryAccessChange) => changeCanaryAccess(change),
    onSuccess,
    // Also after an error: the change may have happened all the same.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: CANARY_ACCESS_QUERY_KEY }),
  });
}

/**
 * The ID of a new entry. Trying the same words again keeps it, so an answer
 * that was lost can't add a second entry.
 */
export function useEntryId(content: string) {
  const [entry, setEntry] = useState({ content: '', id: '' });
  return {
    take() {
      if (entry.id && entry.content === content) return entry.id;
      const id = crypto.randomUUID();
      setEntry({ content, id });
      return id;
    },
    done: () => setEntry({ content: '', id: '' }),
  };
}
