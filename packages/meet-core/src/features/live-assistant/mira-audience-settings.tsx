'use client';

import { RotateCcw, ShieldCheck } from '@tuturuuu/icons';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import {
  SettingsSection,
  SettingsSectionBlock,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useFormatter, useTimeZone, useTranslations } from 'next-intl';
import { useState } from 'react';
import { SettingsField } from '../../../../ui/src/components/ui/custom/settings-field';
import { SettingItemTab } from '../../../../ui/src/components/ui/custom/settings-item-tab';
import { useMeetingTimeZone } from '../call/components/meeting-local-time';
import { MiraAdultNotice } from './mira-adult-notice';
import { MiraConsentDefaultField } from './mira-consent-default-field';
import { useMiraAudience, useSetMiraAudience } from './use-mira-audience';

export function MiraAudienceSettings({ wsId }: { wsId: string }) {
  const t = useTranslations('meet.mira_adults');
  const format = useFormatter();
  const appTimeZone = useTimeZone();
  const browserTimeZone = useMeetingTimeZone();
  const timeZone = appTimeZone ?? browserTimeZone;
  const audience = useMiraAudience(wsId);
  // Every role, the owner included, confirms in their own name before accepting.
  const [confirming, setConfirming] = useState(false);
  const save = useSetMiraAudience(
    wsId,
    (retry) =>
      toast.error(t('save_failed'), {
        description: t('save_failed_description'),
        action: { label: t('retry'), onClick: retry },
      }),
    () => setConfirming(true)
  );
  const checked = save.isPending
    ? save.variables?.attested
    : audience.setting?.attested;
  const role = audience.role;
  if (audience.failed)
    return (
      <SettingsSection>
        <SettingsSectionMessage
          tone="error"
          action={
            <Button
              type="button"
              variant="outline"
              className="min-h-11 rounded-full"
              onClick={audience.retry}
            >
              <RotateCcw className="size-4" />
              {t('retry')}
            </Button>
          }
        >
          {t('load_failed')}
        </SettingsSectionMessage>
      </SettingsSection>
    );

  const icon = <ShieldCheck className="size-4" />;
  const description = (
    <>
      {t('effect')}{' '}
      {t.rich('workspace_terms', {
        terms: (text) => (
          <a
            className="underline underline-offset-4"
            href="https://tuturuuu.com/terms"
            target="_blank"
            rel="noreferrer"
          >
            {text}
          </a>
        ),
        ai: (text) => (
          <a
            className="underline underline-offset-4"
            href="https://tuturuuu.com/products/ai"
            target="_blank"
            rel="noreferrer"
          >
            {text}
          </a>
        ),
      })}
      {checked && audience.setting?.attestedAt && timeZone && (
        <span className="mt-1 block text-xs">
          {t('confirmed_at', {
            date: format.dateTime(new Date(audience.setting.attestedAt), {
              dateStyle: 'medium',
              timeZone,
            }),
          })}
        </span>
      )}
    </>
  );
  return (
    <SettingsSection>
      <SettingsSectionBlock>
        <MiraAdultNotice />
      </SettingsSectionBlock>
      {audience.setting ? (
        <SettingsField
          icon={icon}
          label={t('toggle')}
          description={description}
          layout="compact"
        >
          {(field) => (
            // The label widens the switch to a 44px target without moving it.
            <Label
              htmlFor={field.id}
              className="-my-3 flex min-h-11 min-w-11 cursor-pointer items-center justify-end"
            >
              <Switch
                {...field}
                checked={checked}
                disabled={save.isPending}
                // Turning it on always opens the confirmation, the owner's
                // included; the server refuses an unconfirmed declaration.
                onCheckedChange={(next) =>
                  next ? setConfirming(true) : save.mutate({ attested: false })
                }
              />
            </Label>
          )}
        </SettingsField>
      ) : (
        <SettingItemTab
          icon={icon}
          title={t('toggle')}
          description={description}
          layout="compact"
        />
      )}
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('confirm_title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('confirm_description')}{' '}
              {role && role !== 'owner' ? t(`acting_as.${role}`) : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('decline')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                save.mutate({ attested: true, confirmedByCaller: true })
              }
            >
              {t('allow')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {audience.setting && <MiraConsentDefaultField wsId={wsId} />}
      {audience.setting && (
        <SettingsSectionBlock className="text-muted-foreground text-sm">
          {t('responsibility')}
          {audience.role && audience.role !== 'owner' && (
            <span className="mt-1 block font-medium text-foreground">
              {t(`acting_as.${audience.role}`)}
            </span>
          )}
        </SettingsSectionBlock>
      )}
      {audience.readOnly && (
        <SettingsSectionBlock className="text-muted-foreground text-sm">
          {t('owner_only')}
        </SettingsSectionBlock>
      )}
    </SettingsSection>
  );
}
