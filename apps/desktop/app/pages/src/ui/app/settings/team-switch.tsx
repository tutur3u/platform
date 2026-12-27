import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import type { TeamSwitch as State } from '../../../../../src/shared/team/screens';
import { SettingsRow } from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { call } from '../../this-mac';

async function ask(name: string, given?: { on: boolean }) {
  const answer = await call(name, given);
  if (!answer.ok) throw new Error(answer.why);
  return answer.value as State;
}

export const teamQuery = queryOptions({
  queryKey: ['settings-mac', 'team'],
  queryFn: () => ask('labs.team'),
  staleTime: 0,
  retry: false,
});

/** The switch for the team's screens. It names none of them, and gives no right: our server decides. */
export function TeamSwitch() {
  const { t } = useI18n();
  const client = useQueryClient();
  const { data: state, isPending } = useQuery(teamQuery);
  const turn = useMutation({
    networkMode: 'always',
    mutationFn: (on: boolean) => ask('labs.setTeam', { on }),
    onSuccess: (next) => client.setQueryData(teamQuery.queryKey, next),
    onError: () => void toast.error(t('team.failed')),
    onSettled: () => client.invalidateQueries(teamQuery),
  });
  // The window waits a moment for what is marked so, and then shows all of it.
  if (!state) return isPending ? <span data-waiting="" hidden /> : null;
  const says = !state.signedIn
    ? t('team.signIn')
    : turn.isPending
      ? turn.variables
        ? t('team.asking')
        : ''
      : state.said
        ? t(`team.${state.said}`)
        : state.on
          ? t('team.ready')
          : '';
  return (
    <div>
      <SettingsRow label={t('team.switch')} hint={t('team.switchHint')}>
        <Switch
          aria-label={t('team.switch')}
          checked={turn.isPending ? turn.variables : state.on}
          disabled={!state.signedIn || turn.isPending}
          onCheckedChange={(on) => turn.mutate(on)}
        />
      </SettingsRow>
      <p
        role="status"
        className={says ? 'px-4 pb-3 text-muted-foreground text-sm' : 'sr-only'}
      >
        {says}
      </p>
    </div>
  );
}
