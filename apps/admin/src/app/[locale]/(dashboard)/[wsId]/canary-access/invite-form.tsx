'use client';

import { Button } from '@tuturuuu/ui/button';
import {
  SettingsSection,
  SettingsSectionBlock,
  SettingsSectionFooter,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import {
  changeError,
  dayAfter,
  dayLimits,
  useCanaryChange,
  useEntryId,
} from './change';

const USUAL_DAYS = 30;

export function InviteForm() {
  const t = useTranslations('canary-access');
  const id = useId();
  const [email, setEmail] = useState('');
  const [endsOn, setEndsOn] = useState(() => dayAfter(Date.now(), USUAL_DAYS));
  const entry = useEntryId(`${email} ${endsOn}`);
  const { first, last } = dayLimits(Date.now());
  const invite = useCanaryChange(() => {
    toast.success(t('form.success', { email }));
    entry.done();
    setEmail('');
  });

  return (
    <SettingsSection description={t('form.hint')} title={t('form.title')}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (invite.isPending) return;
          invite.mutate({ action: 'invite', id: entry.take(), email, endsOn });
        }}
      >
        <SettingsSectionBlock>
          <div className="grid gap-5 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor={`${id}-email`}>{t('form.email')}</Label>
              <Input
                autoComplete="off"
                disabled={invite.isPending}
                id={`${id}-email`}
                maxLength={320}
                onChange={(event) => setEmail(event.target.value)}
                placeholder={t('form.email_placeholder')}
                required
                type="email"
                value={email}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor={`${id}-ends`}>{t('form.ends_on')}</Label>
              <Input
                disabled={invite.isPending}
                id={`${id}-ends`}
                max={last}
                min={first}
                onChange={(event) => setEndsOn(event.target.value)}
                required
                suppressHydrationWarning
                type="date"
                value={endsOn}
              />
            </div>
          </div>
        </SettingsSectionBlock>
        {invite.isError && (
          <SettingsSectionMessage tone="error">
            {t(`errors.${changeError(invite.error)}`)}
          </SettingsSectionMessage>
        )}
        <SettingsSectionFooter>
          <Button disabled={invite.isPending} type="submit">
            {t('form.submit')}
          </Button>
        </SettingsSectionFooter>
      </form>
    </SettingsSection>
  );
}
