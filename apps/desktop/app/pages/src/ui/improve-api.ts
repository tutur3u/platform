import { queryOptions, useMutation } from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import type { Improved, ImprovedLink, ImproveSummary, MindStatus } from '../mind/types';
import { api } from './api';
import { useI18n } from './i18n';
import { useMindChanged } from './mind-api';

/** Amounts to choose from for a day, in US dollars. */
export const DAILY_AMOUNTS = [0.5, 1, 2, 5, 10, 20, 50];

/** The same as a number of requests, for models without a known price. */
export const DAILY_REQUESTS = [10, 30, 50, 100, 200, 500, 1_000];

/** The next limit that lets the background go on today. Null, for no limit, when none of the amounts is enough. */
export const nextLimit = (limit: number, spent: number) => DAILY_AMOUNTS.find((amount) => amount > limit && amount > spent) ?? null;

/** Which limit to raise first, what was used of it, and how much more the next request can need. */
export const stoppedBy = ({ settings, ai }: MindStatus) => {
  const own = settings.aiDailyUsd !== null && ai.spent >= settings.aiDailyUsd;
  return own ? { key: 'aiDailyUsd' as const, limit: settings.aiDailyUsd, spent: ai.spent, needs: 0 }
    : ai.everywhere.byNumber ? { key: 'everywhereUnpriced' as const, limit: settings.everywhereUnpriced, spent: ai.everywhere.unpriced, needs: 0 }
    : { key: 'everywhereUsd' as const, limit: settings.everywhereUsd, spent: ai.everywhere.usd, needs: ai.everywhere.needs };
};

/** The cost limit ended the background's work with a cloud model for today. */
export const costStopped = ({ settings, ai }: MindStatus) =>
  settings.ai && ai.costReached && [ai.models.links, ai.models.other].some((model) => model?.place === 'cloud');

export const improveQuery = queryOptions({
  queryKey: ['mind', 'improve', 'summary'],
  queryFn: () => api<ImproveSummary>('/api/improve'),
  refetchInterval: 15_000,
});
/** The kinds of what waits for an answer, in the order they are shown. */
export const WAITING = ['inputs', 'connect', 'duplicate', 'verify', 'facts'] as const satisfies (keyof ImproveSummary['waiting'])[];
/** Everything that waits for an answer, whatever its kind. It is the one number of Explorer: on the tab, beside Autopilot and in the list itself. */
export const waitingTotal = ({ waiting }: ImproveSummary) => Object.values(waiting).reduce((sum, n) => sum + n, 0);
export const runLinksQuery = (id: string) => queryOptions({
  queryKey: ['mind', 'improve', 'run', id],
  queryFn: async () => (await api<{ links: ImprovedLink[] }>(`/api/improve/runs/${id}`)).links,
});

function useUndo<Input, Result>(send: (input: Input) => Promise<Result>) {
  const { errorMessage } = useI18n();
  const changed = useMindChanged();
  return useMutation({ mutationFn: send, onError: (error) => toast.error(errorMessage(error)), onSettled: changed });
}
export const useUndoLink = () => useUndo(({ id, link, revision }: Pick<ImprovedLink, 'id' | 'link' | 'revision'>) =>
  api<{ ok: true }>(`/api/improve/links/${id}/undo`, { method: 'POST', body: { link, seen: revision } }));
export const useUndoRun = () => useUndo((id: string) => api<Improved>(`/api/improve/runs/${id}/undo`, { method: 'POST' }));
