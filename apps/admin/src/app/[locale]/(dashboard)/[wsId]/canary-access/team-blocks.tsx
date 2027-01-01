'use client';

import { InternalApiError } from '@tuturuuu/internal-api';
import type { CanaryBlockView } from '@tuturuuu/internal-api/infrastructure';
import { Button } from '@tuturuuu/ui/button';
import {
  SettingsSection,
  SettingsSectionBlock,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { useFormatter, useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { changeError, useCanaryChange, useEntryId } from './change';

export function TeamBlocks({
  blocks,
  allowances,
}: {
  blocks: CanaryBlockView[];
  allowances: Pick<CanaryBlockView, 'id' | 'email'>[];
}) {
  const t = useTranslations('canary-access');
  const format = useFormatter();
  const id = useId();
  const [email, setEmail] = useState('');
  const entry = useEntryId(email);
  const block = useCanaryChange(() => {
    entry.done();
    setEmail('');
  });
  const lift = useCanaryChange(() => {});
  const error = block.error ?? lift.error;
  const conflict =
    error instanceof InternalApiError ? error.canaryBlock : undefined;

  return (
    <SettingsSection description={t('blocks.hint')} title={t('blocks.title')}>
      <SettingsSectionBlock>
        <form
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (block.isPending) return;
            lift.reset();
            const button = (event.nativeEvent as SubmitEvent).submitter;
            block.mutate({
              action: 'except',
              rule:
                button instanceof HTMLButtonElement && button.value === 'allow'
                  ? 'allowed'
                  : 'blocked',
              id: entry.take(),
              email,
            });
          }}
        >
          <Label htmlFor={`${id}-email`}>{t('blocks.email')}</Label>
          <div className="flex flex-wrap gap-2">
            <Input
              className="min-w-48 flex-1"
              autoComplete="off"
              disabled={block.isPending}
              id={`${id}-email`}
              maxLength={320}
              onChange={(event) => setEmail(event.target.value)}
              placeholder={t('blocks.email_placeholder')}
              required
              type="email"
              value={email}
            />
            <Button
              disabled={block.isPending}
              type="submit"
              variant="destructive"
            >
              {t('blocks.add')}
            </Button>
            <Button
              disabled={block.isPending}
              type="submit"
              value="allow"
              variant="outline"
            >
              {t('blocks.allow')}
            </Button>
          </div>
        </form>
      </SettingsSectionBlock>
      {error && (
        <SettingsSectionMessage tone="error">
          {conflict
            ? t('blocks.conflict', conflict)
            : t(`errors.${changeError(error)}`)}
        </SettingsSectionMessage>
      )}
      {allowances.length > 0 && (
        <ul className="divide-y divide-border">
          {allowances.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 md:px-5"
            >
              <span className="break-all text-sm">
                {t('blocks.allowed', { email: item.email })}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={lift.isPending}
                onClick={() => {
                  block.reset();
                  lift.mutate({ action: 'unexcept', id: item.id });
                }}
              >
                {t('blocks.remove')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {blocks.length > 0 && (
        <ul className="divide-y divide-border">
          {blocks.map((item) => (
            <li
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 md:px-5"
              key={item.id}
            >
              <div className="min-w-0 space-y-1">
                <p className="break-all font-medium text-sm">{item.email}</p>
                <p className="text-muted-foreground text-sm">
                  {t('blocks.since', {
                    date: format.dateTime(new Date(item.blockedAt), {
                      dateStyle: 'medium',
                    }),
                  })}
                </p>
              </div>
              <Button
                aria-label={t('blocks.lift_for', { email: item.email })}
                disabled={lift.isPending}
                onClick={() => {
                  block.reset();
                  lift.mutate({ action: 'unexcept', id: item.id });
                }}
                size="sm"
                variant="outline"
              >
                {t('blocks.lift')}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </SettingsSection>
  );
}
