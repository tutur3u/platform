import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { ValKeyState } from '../../../../../src/shared/val/actions';
import { DropdownMenuItem } from '../../components/single-line-menu';
import type { MessageKey } from '../../i18n/en';
import { useI18n } from '../../i18n';
import { errorFor, requestVal, valState } from '../val-calls';
import { KeyRow } from './key-row';

type Doing = 'enroll' | 'list' | 'remove';

/** RMIT Val in the list of keys, like every other service there. */
export function ValKey() {
  const { t } = useI18n();
  const [doing, setDoing] = useState<Doing | null>(null);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  /** What "Try again" does. A key that wasn't saved is asked for once more. */
  const [failed, setFailed] = useState<Doing>('list');
  const { data, refetch } = useQuery({
    queryKey: ['settings-mac', 'val-key'],
    queryFn: () => valState<ValKeyState>('val.keyState'),
    networkMode: 'always',
    retry: false,
    gcTime: 0,
  });
  if (!data) return null;
  const { round, on, saved, connected } = data;
  async function run(what: Doing, more: { replace?: true } = {}) {
    if (doing) return;
    setDoing(what);
    setProblem(null);
    try {
      const name = `val.${what}` as const;
      const reply = await requestVal(name, { round, ...more });
      const isLeftOut = reply.kind === 'done' && reply.connected === false;
      const error = isLeftOut
        ? 'aiModels.notConnected'
        : errorFor(reply, name);
      if (error) setProblem(error);
      setFailed(isLeftOut ? 'list' : what);
      await refetch();
    } finally {
      setDoing(null);
    }
  }
  const words = (): MessageKey => {
    if (doing === 'list' || (doing === 'enroll' && saved && !connected))
      return 'aiModels.connecting';
    if (problem) return problem;
    if (data.problem) return `val.${data.problem}`;
    if (!saved) return 'val.who';
    if (!on) return 'val.isOff';
    return connected ? 'aiModels.connected' : 'aiModels.keySaved';
  };
  const item = (label: MessageKey, act: () => void, isLast = false) => (
    <DropdownMenuItem
      onSelect={act}
      {...(isLast && { variant: 'destructive' as const })}
    >
      {t(label)}
    </DropdownMenuItem>
  );
  const isUsable = on && saved && !data.problem;
  const replace = () => void run('enroll', { replace: true });
  return (
    <KeyRow
      name={t('val.switch')}
      status={t(words())}
      isProblem={doing === null && (problem ?? data.problem) != null}
      isBusy={doing !== null}
      {...(on &&
        !saved &&
        !data.problem && { add: () => void run('enroll') })}
      {...(problem &&
        isUsable &&
        failed !== 'remove' && {
          again: failed === 'enroll' ? replace : () => void run('list'),
        })}
      menu={
        saved && (
          <>
            {isUsable && item('aiModels.check', () => void run('list'))}
            {isUsable && item('aiModels.replace', replace)}
            {item('aiModels.remove', () => void run('remove'), true)}
          </>
        )
      }
    />
  );
}
