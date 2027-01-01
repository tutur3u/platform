import { useMutation, useQueryClient } from '@tanstack/react-query';
import { InternalApiError } from '@tuturuuu/internal-api';
import {
  type CanaryAccessChange,
  type ListCanaryAccessResponse,
  changeCanaryAccess,
} from '@tuturuuu/internal-api/infrastructure';
import { useRef, useState } from 'react';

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
  'changed',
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
  const retry = useRef<{
    key: string;
    requestId: string;
    revision: number;
  } | null>(null);
  return useMutation({
    mutationFn: async (change: CanaryAccessChange) => {
      const key = JSON.stringify(change);
      if (retry.current?.key !== key) {
        const page = queryClient.getQueryData<{
          pages: ListCanaryAccessResponse[];
        }>(CANARY_ACCESS_QUERY_KEY)?.pages[0];
        if (page?.revision === undefined)
          throw new Error('Canary list unavailable');
        retry.current = {
          key,
          revision: page.revision,
          requestId: crypto.randomUUID(),
        };
      }
      const { requestId, revision } = retry.current;
      return changeCanaryAccess({ ...change, requestId, revision });
    },
    onError(error) {
      if (
        error instanceof InternalApiError &&
        error.status < 500 &&
        error.code !== 'second_step'
      )
        retry.current = null;
    },
    onSuccess() {
      retry.current = null;
      onSuccess();
    },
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
