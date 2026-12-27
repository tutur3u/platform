'use client';

import { getInternalApiClient } from '@tuturuuu/internal-api/client';
import { withAppBase } from '@tuturuuu/start-bridge/app-url';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import {
  SettingsSectionBlock,
  SettingsSectionFooter,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { Label } from '@tuturuuu/ui/label';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import type { EasyChange, EasyLink } from '@/lib/easy-links';

type Status =
  | 'idle'
  | 'selected'
  | 'saving'
  | 'saved'
  | 'conflict'
  | 'busy'
  | 'reauth'
  | 'unknown';

async function save(change: EasyChange): Promise<Status> {
  try {
    const response = await getInternalApiClient({ maxRetries: 0 }).fetch(
      '/api/v1/infrastructure/easy',
      {
        method: 'POST',
        credentials: 'same-origin',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(change),
      }
    );
    if (response.status === 409) return 'conflict';
    if (response.status === 503) return 'busy';
    if (response.status === 401 || response.status === 403) return 'reauth';
    if (response.ok && (await response.json())?.saved === true) return 'saved';
  } catch {
    // A lost response may follow a committed change. Read before retrying.
  }
  return 'unknown';
}

export function LinkControls({ link }: { link: EasyLink }) {
  const t = useTranslations('easy');
  const id = useId();
  const [status, setStatus] = useState<Status>('idle');
  const current = link.ws_id;
  const approved = link.allowed_ws_id;
  const name = link.allowed_ws_name;
  const matched = current !== null && current === approved;
  const active = link.enabled || link.push_enabled;
  const action = active ? 'disable' : matched ? 'enable' : 'bind';
  const target = action === 'bind' ? approved : current;
  const blocked =
    action === 'disable'
      ? null
      : !approved || !name
        ? 'unavailable'
        : action === 'bind' && link.has_dependents
          ? 'dependent'
          : action === 'enable' && link.partner === 'easy'
            ? 'locked'
            : null;

  async function submit() {
    if (status !== 'selected' || !target || blocked) return;
    setStatus('saving');
    const result = await save({
      partner: link.partner,
      action,
      ws_id: target,
      version: link.version,
    });
    setStatus(result);
    if (result === 'saved') window.location.reload();
  }

  return (
    <>
      {current && (
        <SettingsSectionBlock className="wrap-anywhere">
          <span className="text-sm">{matched && name ? name : current}</span>
        </SettingsSectionBlock>
      )}
      {blocked || !target ? (
        <SettingsSectionMessage>
          {t(blocked ?? 'unavailable')}
        </SettingsSectionMessage>
      ) : status === 'idle' || status === 'selected' || status === 'saving' ? (
        <SettingsSectionFooter className="items-center justify-between">
          <Label className="flex min-w-0 items-center" htmlFor={id}>
            <Checkbox
              checked={status !== 'idle'}
              disabled={status === 'saving'}
              id={id}
              onCheckedChange={(value) =>
                setStatus(value === true ? 'selected' : 'idle')
              }
            />
            <span className="min-w-0 wrap-anywhere">
              {action === 'bind'
                ? t('choose', { name: name ?? '' })
                : t(action)}
            </span>
          </Label>
          <Button
            aria-label={t('save_for', {
              workspace: t(link.partner === 'easy' ? 'production' : 'test'),
            })}
            disabled={status !== 'selected'}
            onClick={submit}
            size="sm"
            type="button"
          >
            {status === 'saving' ? t('saving') : t('save')}
          </Button>
        </SettingsSectionFooter>
      ) : (
        <SettingsSectionMessage
          action={
            status === 'reauth' ? (
              <a
                className="underline"
                href={withAppBase('/login?refresh=1&next=%2Finternal%2Feasy')}
              >
                {t('sign_in')}
              </a>
            ) : (
              <Button
                onClick={() => window.location.reload()}
                size="sm"
                variant="outline"
              >
                {t('reload')}
              </Button>
            )
          }
          tone={status === 'saved' ? 'default' : 'error'}
        >
          {t(status)}
        </SettingsSectionMessage>
      )}
    </>
  );
}
