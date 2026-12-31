import {
  queryOptions,
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import {
  type Lab,
  LABS_HERE,
  type LabsState,
} from '../../../../../src/shared/labs';
import { TEAM_HERE } from '../../../../../src/shared/team/screens';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { call } from '../../this-mac';
import { SettingsColumn } from './column';
import { StageHint } from './stage-hint';
import { ValRow } from './val-switch';
import { TeamSwitch } from './team-switch';

type Choice = Lab | 'computer';
type SessionLabs = LabsState & { computer?: boolean };

/** A locked app refuses, and what was known before stays. */
async function ask(name: string, given?: { lab: Choice; on: boolean }) {
  const answer = await call(name, given);
  if (!answer.ok) throw new Error(answer.why);
  return answer.value;
}

export const labsQuery = queryOptions({
  queryKey: ['settings-mac', 'labs'],
  queryFn: async () => (await ask('labs.state')) as SessionLabs,
  staleTime: Number.POSITIVE_INFINITY,
  retry: false,
});

/** Settings, Labs. `labs` are the experiments that this build has. */
export default function Labs({
  labs = LABS_HERE,
  team = TEAM_HERE,
}: {
  part?: string;
  labs?: readonly Lab[];
  team?: boolean;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const state = useSuspenseQuery(labsQuery).data;
  const turn = useMutation({
    networkMode: 'always',
    // One after the other, so that the last choice wins.
    scope: { id: 'labs' },
    mutationFn: (given: { lab: Choice; on: boolean }) => ask('labs.set', given),
    onError: () => void toast.error(t('labs.failed')),
    onSettled: () => client.invalidateQueries(labsQuery),
  });
  const shown: readonly Choice[] =
    typeof state.computer === 'boolean' ? [...labs, 'computer'] : labs;
  const isOn = (lab: Choice) =>
    turn.isPending && turn.variables.lab === lab
      ? turn.variables.on
      : state[lab] === true;
  return (
    <SettingsColumn>
      <SettingsSection title={t('labs.title')} description={t('labs.hint')}>
        {shown.map((lab) => (
          <SettingsRow
            key={lab}
            label={t(`labs.${lab}`)}
            hint={
              lab === 'stage' ? (
                <StageHint isOn={isOn(lab) && !turn.isPending} />
              ) : (
                t(`labs.${lab}Hint`)
              )
            }
          >
            <Switch
              aria-label={t(`labs.${lab}`)}
              checked={isOn(lab)}
              onCheckedChange={(on) => turn.mutate({ lab, on })}
            />
          </SettingsRow>
        ))}
        <ValRow />
        {team && <TeamSwitch />}
      </SettingsSection>
    </SettingsColumn>
  );
}
