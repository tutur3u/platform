import { useQuery } from '@tanstack/react-query';
import {
  type FigureCheck,
  STAGE_CHECK,
} from '../../../../../src/shared/mira-stage';
import { useI18n } from '../../i18n';
import { call } from '../../this-mac';

const WORDS = {
  ready: 'labs.stageBy',
  missing: 'labs.stageMissing',
  damaged: 'labs.stageDamaged',
} as const satisfies Record<FigureCheck, string>;

export const figureQuery = {
  queryKey: ['settings-mac', 'mira-stage'],
  queryFn: async () => {
    const answer = await call(STAGE_CHECK);
    if (!answer.ok) throw new Error(answer.why);
    return answer.value as FigureCheck;
  },
  staleTime: 0,
  retry: false,
};

/** What the switch does and, once it is on, who made the figure or why none shows. The chat itself stays silent about it. */
export function StageHint({ isOn }: { isOn: boolean }) {
  const { t } = useI18n();
  const { data } = useQuery({
    ...figureQuery,
    enabled: isOn,
    networkMode: 'always',
  });
  return (
    <>
      {t('labs.stageHint')}
      {isOn && data && (
        <span className="block" role="status">
          {t(WORDS[data])}
        </span>
      )}
    </>
  );
}
