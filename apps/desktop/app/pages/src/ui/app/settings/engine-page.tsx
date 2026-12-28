import { Button } from '@tuturuuu/ui/button';
import { type ReactNode, useState } from 'react';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { call } from '../../this-mac';
import { SettingsColumn } from './column';
import { useAppFacts } from './mac-api';

export function EnginePage({ children }: { children: ReactNode }) {
  const { language, t } = useI18n();
  const facts = useAppFacts();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (facts.data?.engineRunning === true) return children;
  const vi = language === 'vi';
  const start = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    const result = await call('settings.startEngine');
    const updated = await facts.refetch();
    setFailed(!result.ok || !updated.data?.engineRunning);
    setBusy(false);
  };
  return (
    <SettingsColumn>
      <SettingsSection title="Lumen">
        <div data-engine-stopped="">
          <SettingsRow
            label={
              vi
                ? 'Lumen chưa chạy trên máy này.'
                : 'Lumen is stopped on this Mac.'
            }
          >
            <Button
              type="button"
              size="sm"
              disabled={busy}
              onClick={() => void start()}
            >
              {vi ? 'Khởi động Lumen' : 'Start Lumen'}
            </Button>
          </SettingsRow>
        </div>
        {failed && (
          <p role="alert" className="p-4 text-destructive text-sm">
            {t('frame.failed')}
          </p>
        )}
      </SettingsSection>
    </SettingsColumn>
  );
}
