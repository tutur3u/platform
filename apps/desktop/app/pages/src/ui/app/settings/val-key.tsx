import { useQuery } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useState } from 'react';
import type { ValKeyState } from '../../../../../src/shared/val/actions';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { errorFor, requestVal, valState } from '../val-calls';

export function ValKey() {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const { data, refetch } = useQuery({
    queryKey: ['settings-mac', 'val-key'],
    queryFn: () => valState<ValKeyState>('val.keyState'),
    networkMode: 'always',
    retry: false,
    gcTime: 0,
  });
  if (!data) return null;
  const { round, on, saved } = data;
  async function run(
    name: 'val.verify' | 'val.enroll' | 'val.remove' | 'val.list'
  ) {
    if (busy) return;
    setBusy(true);
    try {
      const reply = await requestVal(name, { round });
      const error = errorFor(reply, name);
      if (error) toast.error(t(error));
      else if (reply.kind === 'done' && name === 'val.list')
        toast.success(t('val.ready'));
      else if (reply.kind === 'done' && name === 'val.verify')
        toast.success(t('val.verified'));
      await refetch();
    } finally {
      setBusy(false);
    }
  }
  return (
    <SettingsSection title={t('val.switch')}>
      <SettingsRow
        label={
          data.problem
            ? t(data.problem === 'damaged' ? 'val.damaged' : 'val.unavailable')
            : on
              ? t('val.switchHint')
              : t('val.kept')
        }
        wide
      >
        <div className="flex flex-wrap gap-2">
          {on && !data.problem && !saved && (
            <Button disabled={busy} onClick={() => void run('val.enroll')}>
              {t('val.add')}
            </Button>
          )}
          {on && !data.problem && saved && (
            <Button
              disabled={busy}
              onClick={(event) => {
                if (event.isTrusted) void run('val.list');
              }}
            >
              {t('val.list')}
            </Button>
          )}
          {on && !data.problem && saved && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={(event) => {
                if (event.isTrusted) void run('val.verify');
              }}
            >
              {t('val.verify')}
            </Button>
          )}
          {saved && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void run('val.remove')}
            >
              {t('val.remove')}
            </Button>
          )}
        </div>
      </SettingsRow>
    </SettingsSection>
  );
}
