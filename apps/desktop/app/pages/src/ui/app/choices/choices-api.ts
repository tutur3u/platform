import {
  type QueryClient,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import {
  type AnyChoice,
  type AppChoice,
  type AppChoices,
  type ChoicesCall,
  type ChoicesCalls,
  type ChoicesState,
  CHOOSING_APPS,
  type ChoosingApp,
  choicesOf,
  isAppChoice,
  isLocalChoice,
  isMacChoice,
  type LocalChoice,
  type LocalChoices,
  USUAL_LOCAL,
  type ValueOf,
} from '../../../../../src/shared/choices/calls';
import { useI18n } from '../../i18n';
import { call } from '../../this-mac';
import { answersAhead, isSeen } from '../settings/ahead';
import { leaveFor } from '../settings/mac-api';
import { hasNoAnswer, useUnsaved } from '../settings/saving';

async function ask<Name extends ChoicesCall>(
  name: Name,
  given: ChoicesCalls[Name]['given']
): Promise<ChoicesCalls[Name]['answer']> {
  const answer = await call(`choices.${name}`, given);
  if (!answer.ok) throw new Error(answer.why);
  return answer.value as ChoicesCalls[Name]['answer'];
}

const KEY = ['app-choices'];
const CHANGE = [...KEY, 'change'];
const CHANGE_HERE = [...KEY, 'change-here'];
type Change = { choice: AppChoice; value: string };
type ChangeHere = { choice: LocalChoice; value: string };
/** What this Mac knows already. It needs no internet, so it is there before the page is. */
const stateQuery = queryOptions({
  queryKey: [...KEY, 'state'],
  queryFn: () => ask('state', {}),
  staleTime: Number.POSITIVE_INFINITY,
});

const keepIn = (client: QueryClient, known: AppChoices) =>
  client.setQueryData<ChoicesState>(stateQuery.queryKey, (before) => ({
    ...{ signedIn: true, known },
    here: before?.here ?? USUAL_LOCAL,
  }));
/** Asks the account each time the page opens, because a choice may come from elsewhere. */
const accountQuery = (client: QueryClient, app: ChoosingApp) => {
  const queryKey = [...KEY, app];
  return queryOptions({
    queryKey,
    queryFn: async () => {
      const isAhead = !isSeen(client, queryKey);
      const { known, failed } = await ask('load', {
        app,
        ...(isAhead && { ahead: true }),
      });
      keepIn(client, known);
      return failed;
    },
    staleTime: 0,
  });
};

/** Once, before the first page is drawn. */
export const startAppChoices = (client: QueryClient) =>
  answersAhead(
    client,
    { ...stateQuery, queryFn: () => ask('state', {}) },
    CHOOSING_APPS.map((app) => {
      const { queryKey, queryFn } = accountQuery(client, app);
      return { queryKey, queryFn: queryFn as () => Promise<unknown> };
    })
  );

/** What the account has chosen for one app, and a way to change it. */
export function useAppChoices(app: ChoosingApp) {
  const client = useQueryClient();
  const { t } = useI18n();
  const keep = (known: AppChoices) => keepIn(client, known);
  const state = useQuery(stateQuery).data;
  const account = useQuery({
    ...accountQuery(client, app),
    enabled: state?.signedIn === true,
    // Back online, the choices can be used again by themselves.
    refetchOnReconnect: true,
  });
  const change = useMutation({
    mutationKey: CHANGE,
    // Sent at once, because the app takes a choice only right after a click. It keeps their order.
    mutationFn: (given: Change) => ask('set', given),
    // Only what the account has taken is known. Until then it is unsaved.
    onSuccess: keep,
    onError: () => {
      toast.error(t('choices.notSaved'));
      // It may have arrived all the same, so only the account knows.
      void account.refetch();
    },
  });
  /** Without an account, or for this Mac alone. It stays here, and needs no internet. */
  const changeHere = useMutation({
    mutationKey: CHANGE_HERE,
    networkMode: 'always',
    mutationFn: (given: ChangeHere) => ask('setHere', given),
    onSuccess: (here: LocalChoices) =>
      client.setQueryData<ChoicesState>(
        stateQuery.queryKey,
        (before) => before && { ...before, here }
      ),
    onError: () => void toast.error(t('choices.notSaved')),
  });
  const isNobody = state?.signedIn === false;
  const unsavedThere = useUnsaved<Change>(CHANGE);
  const unsavedHere = useUnsaved<Change>(CHANGE_HERE);
  /** With an account, its own choices count, and those of this Mac that it doesn't have. */
  const countsHere = (choice: string) => isNobody || isMacChoice(choice);
  const unsaved = [
    ...(isNobody ? [] : unsavedThere),
    ...unsavedHere.filter(({ choice }) => countsHere(choice)),
  ];
  const shown = {
    ...(isNobody ? {} : state?.known),
    ...Object.fromEntries(
      Object.entries(state?.here ?? {}).filter(([choice]) => countsHere(choice))
    ),
    ...Object.fromEntries(unsaved.map(({ choice, value }) => [choice, value])),
  } as { [Name in AnyChoice]?: ValueOf<Name> };
  const failure = (): 'offline' | 'offlineOld' | 'old' | 'failed' | null => {
    if (!hasNoAnswer(account)) return null;
    const isKnown = choicesOf(app).some((choice) => state?.known?.[choice]);
    if (!navigator.onLine) return isKnown ? 'offlineOld' : 'offline';
    return isKnown ? 'old' : 'failed';
  };
  return {
    signedIn: state?.signedIn,
    /** With what is being saved. `isSaving` tells the two apart. */
    valueOf: <Name extends AnyChoice>(choice: Name) => shown[choice],
    isSaving: (choice: AnyChoice) =>
      unsaved.some((one) => one.choice === choice),
    /** The account has answered since Settings opened, and for the person who is signed in, so this one can be changed. */
    isReady: (choice: AnyChoice) =>
      isMacChoice(choice)
        ? state !== undefined
        : isNobody
          ? isLocalChoice(choice)
          : Boolean(state?.known) &&
            account.isSuccess &&
            !account.isRefetchError &&
            !account.data.includes(choice),
    /** The account gave no answer at all. `old` and `offlineOld`: what is shown was known before. */
    failure: failure(),
    /** The account gave no answer about this one, but about others. */
    hasFailed: (choice: AnyChoice) =>
      isAppChoice(choice) &&
      !account.isError &&
      (account.data?.includes(choice) ?? false),
    isAsking: account.isFetching,
    again: () => void account.refetch(),
    choose: <Name extends AnyChoice>(choice: Name, value: ValueOf<Name>) => {
      if (countsHere(choice)) {
        if (isLocalChoice(choice)) changeHere.mutate({ choice, value });
      } else if (isAppChoice(choice)) change.mutate({ choice, value });
    },
    signIn: () => void leaveFor({ to: 'sign-in' }),
  };
}
