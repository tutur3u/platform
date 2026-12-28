import { type MutationKey, useMutationState } from '@tanstack/react-query';

/**
 * What was chosen on a page and isn't saved yet, the last click last. The page
 * shows it and says "Saving…" beside its name. Once saving failed it is gone
 * from here, and the page shows what was saved before.
 */
export const useUnsaved = <Given>(mutationKey: MutationKey): Given[] =>
  useMutationState({
    filters: { mutationKey, status: 'pending' },
    select: ({ state }) => state.variables as Given,
  });

/**
 * The account couldn't be asked, and hasn't answered since. It stays so while
 * it is asked again, so that the button for it keeps its place.
 */
export const hasNoAnswer = (asked: {
  errorUpdateCount: number;
  isSuccess: boolean;
}): boolean => asked.errorUpdateCount > 0 && !asked.isSuccess;
