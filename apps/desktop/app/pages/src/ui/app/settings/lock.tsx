import { Lock } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Switch } from '@tuturuuu/ui/switch';
import { useId, useState } from 'react';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { SettingsColumn } from './column';
import { LockTime } from './lock-time';
import { changeAppLock, lockNow, useAppLock, useReadLock } from './mac-api';

/** The lock of the app. macOS asks who it is, and the app says what went wrong, so this page only shows how it is now. */
export default function LockPage() {
  const { t } = useI18n();
  const id = useId();
  const lock = useAppLock().data;
  const readAgain = useReadLock();
  const [isAsking, setAsking] = useState(false);
  if (!lock) return null;
  /** Nothing moves before the lock has been read again, whatever the answer was. */
  const ask = async (does: () => Promise<unknown>) => {
    if (isAsking) return;
    setAsking(true);
    try {
      await does();
      await readAgain();
    } finally {
      setAsking(false);
    }
  };
  return (
    <SettingsColumn>
      <SettingsSection
        title={t('lock.title')}
        description={t(lock.hasTouchId ? 'lock.hintTouchId' : 'lock.hint')}
      >
        <SettingsRow
          label={<label htmlFor={`${id}-on`}>{t('lock.on')}</label>}
          hint={t('lock.when')}
        >
          {/* Return changes nothing here: it could be meant for a box that was open just before. */}
          <Switch
            id={`${id}-on`}
            checked={lock.on}
            disabled={isAsking}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.preventDefault();
            }}
            onCheckedChange={(on) => void ask(() => changeAppLock({ on }))}
          />
        </SettingsRow>
        {/* What was chosen here stays while it can't be seen. */}
        {lock.on && (
          <>
            <SettingsRow
              label={<span id={`${id}-after`}>{t('lock.after')}</span>}
            >
              <LockTime
                after={lock.after}
                isAsking={isAsking}
                labelledBy={`${id}-after`}
                choose={(after) => void ask(() => changeAppLock({ after }))}
              />
            </SettingsRow>
            <SettingsRow label={t('lock.nowHint')}>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isAsking}
                onClick={() => void ask(lockNow)}
              >
                <Lock aria-hidden="true" />
                {t('lock.now')}
              </Button>
            </SettingsRow>
          </>
        )}
      </SettingsSection>
      <section className="settings-section-heading space-y-2 text-muted-foreground text-sm">
        <h3 className="font-medium text-foreground">{t('lock.limits')}</h3>
        <ul className="list-disc space-y-1 pl-5">
          <li>{t('lock.limitFiles')}</li>
          <li>{t('lock.limitQuestion')}</li>
          <li>{t('lock.limitWindow')}</li>
        </ul>
      </section>
    </SettingsColumn>
  );
}
