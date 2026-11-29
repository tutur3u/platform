'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  confirmMeetMiraAccountFromSettings,
  type MeetMiraAccountConfirmation,
  readMeetMiraAccountConfirmation,
  withdrawMeetMiraAccountFromSettings,
} from '@tuturuuu/internal-api/meet-call';
import { MiraConfirmDialog } from '@tuturuuu/meet-core/features/call/components/mira-confirm-dialog';
import { miraAccountConfirmationKey } from '@tuturuuu/meet-core/features/live-assistant/use-mira-account-confirmation';
import { Button } from '@tuturuuu/ui/button';
import { SettingsField } from '@tuturuuu/ui/custom/settings-field';
import {
  SettingsSection,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

type AccountStatus = Pick<
  MeetMiraAccountConfirmation,
  'confirmed' | 'confirmable'
>;

/**
 * Lives under the shared confirmation key, so invalidating that key from a
 * call also refreshes this switch.
 */
export const miraAccountSettingsKey = (accountId: string) => [
  ...miraAccountConfirmationKey(accountId),
  'settings',
];

/**
 * The account's Mira confirmation as one switch. Turning it off withdraws at
 * once and rolls back if the withdrawal fails. Turning it on asks for the
 * account statement first and turns on only after it is stored.
 */
export function MiraSettings({ accountId }: { accountId: string }) {
  const t = useTranslations('meet.mira_consent');
  const settingsT = useTranslations('meet.mira_adults');
  const locale = useLocale();
  const client = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const queryKey = miraAccountSettingsKey(accountId);
  const status = useQuery({
    queryKey,
    queryFn: async ({ signal }): Promise<AccountStatus> => {
      const account = await readMeetMiraAccountConfirmation(signal);
      if (account.accountId !== accountId)
        throw new Error('Mira account changed');
      return {
        confirmed: account.confirmed,
        confirmable: account.confirmable ?? false,
      };
    },
    retry: false,
  });

  const store = (confirmed: boolean) => {
    client.setQueryData<AccountStatus>(queryKey, (current) =>
      current ? { ...current, confirmed } : current
    );
    client.setQueryData(miraAccountConfirmationKey(accountId), confirmed);
  };

  const withdraw = useMutation({
    mutationFn: () => withdrawMeetMiraAccountFromSettings(accountId),
    onMutate: async () => {
      await client.cancelQueries({
        queryKey: miraAccountConfirmationKey(accountId),
      });
      const previous = client.getQueryData<AccountStatus>(queryKey);
      store(false);
      return { previous };
    },
    onError: (_error, _input, context) => {
      if (context?.previous) store(context.previous.confirmed);
      toast.error(t('withdraw_account_failed'));
    },
  });
  const confirm = useMutation({
    mutationFn: () => confirmMeetMiraAccountFromSettings(accountId, locale),
    onSuccess: async () => {
      await client.cancelQueries({
        queryKey: miraAccountConfirmationKey(accountId),
      });
      store(true);
      setConfirming(false);
    },
  });

  if (status.isError && !status.data)
    return (
      <SettingsSection>
        <SettingsSectionMessage
          tone="error"
          action={
            <Button
              type="button"
              variant="outline"
              onClick={() => void status.refetch()}
            >
              {settingsT('retry')}
            </Button>
          }
        >
          {t('withdraw_account_load_failed')}
        </SettingsSectionMessage>
      </SettingsSection>
    );

  const account = status.data;
  const busy = withdraw.isPending || confirm.isPending;
  return (
    <SettingsSection>
      <SettingsField
        label={t('allow_in_meetings')}
        description={t('allow_in_meetings_description')}
      >
        {(control) =>
          account ? (
            <Switch
              {...control}
              checked={account.confirmed}
              disabled={busy || (!account.confirmed && !account.confirmable)}
              onCheckedChange={(next) => {
                if (!next) return withdraw.mutate();
                confirm.reset();
                setConfirming(true);
              }}
            />
          ) : (
            <Skeleton aria-hidden className="h-5 w-9 rounded-full" />
          )
        }
      </SettingsField>
      <MiraConfirmDialog
        open={confirming}
        pending={confirm.isPending}
        failed={confirm.isError}
        onConfirm={() => confirm.mutate()}
        onDismiss={() => setConfirming(false)}
      />
    </SettingsSection>
  );
}
