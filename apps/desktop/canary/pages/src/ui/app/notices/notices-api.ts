import {
  type QueryClient,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import type {
  Choice,
  Choices,
  NoticesCall,
  NoticesCalls,
  NoticesState,
} from '../../../../../src/shared/notices/calls';
import { useI18n } from '../../i18n';
import { call } from '../../this-mac';
import { answersAhead, isSeen } from '../settings/ahead';
import { leaveFor } from '../settings/mac-api';
import { hasNoAnswer, useUnsaved } from '../settings/saving';

async function ask<Name extends NoticesCall>(
  name: Name,
  given: NoticesCalls[Name]['given']
): Promise<NoticesCalls[Name]['answer']> {
  const answer = await call(`notices.${name}`, given);
  if (!answer.ok) throw new Error(answer.why);
  return answer.value as NoticesCalls[Name]['answer'];
}

const KEY = ['notices'];
const CHANGE = [...KEY, 'change'];
type Change = { choice: Choice; on: boolean };
/** What this Mac knows already. It needs no internet, so it is there before the page is. */
const stateQuery = queryOptions({
  queryKey: [...KEY, 'state'],
  queryFn: () => ask('state', {}),
  staleTime: Number.POSITIVE_INFINITY,
});

const keepIn = (client: QueryClient, known: Choices) =>
  client.setQueryData<NoticesState>(stateQuery.queryKey, {
    signedIn: true,
    known,
  });
/** Asks the account each time the page opens, because a choice may come from elsewhere. */
const accountQuery = (client: QueryClient) => {
  const queryKey = [...KEY, 'account'];
  return {
    queryKey,
    queryFn: async () => {
      const isAhead = !isSeen(client, queryKey);
      const known = await ask('load', isAhead ? { ahead: true } : {});
      keepIn(client, known);
      return known;
    },
    staleTime: 0,
  };
};

/** Once, before the first page is drawn. */
export const startNotices = (client: QueryClient) =>
  answersAhead(client, { ...stateQuery, queryFn: () => ask('state', {}) }, [
    accountQuery(client),
  ]);

export function useNotices() {
  const client = useQueryClient();
  const { t } = useI18n();
  const keep = (known: Choices) => keepIn(client, known);
  const state = useQuery(stateQuery).data;
  const account = useQuery({
    ...accountQuery(client),
    enabled: state?.signedIn === true,
    // Back online, the choices can be used again by themselves.
    refetchOnReconnect: true,
  });
  const change = useMutation({
    mutationKey: CHANGE,
    // Sent at once, because the app takes a choice only right after a click. It keeps their order.
    mutationFn: ({ choice, on }: Change) => ask('set', { choice, on }),
    // Only what the account has taken is known. Until then it is unsaved.
    onSuccess: keep,
    onError: () => {
      toast.error(t('notices.notSaved'));
      // It may have arrived all the same, so only the account knows.
      void account.refetch();
    },
  });
  const unsaved = useUnsaved<Change>(CHANGE);
  const known = state?.known ?? null;
  return {
    signedIn: state?.signedIn,
    /** With what is being saved. `isSaving` tells the two apart. */
    shown: known && {
      ...known,
      ...Object.fromEntries(unsaved.map(({ choice, on }) => [choice, on])),
    },
    isSaving: (choice: Choice) => unsaved.some((one) => one.choice === choice),
    /** The account has answered since Settings opened, so its choices can be changed. */
    isReady: account.isSuccess && !account.isRefetchError,
    hasFailed: hasNoAnswer(account),
    isAsking: account.isFetching,
    again: () => void account.refetch(),
    choose: (choice: Choice, on: boolean) => change.mutate({ choice, on }),
    signIn: () => void leaveFor({ to: 'sign-in' }),
  };
}
