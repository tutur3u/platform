'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { InternalApiError } from '@tuturuuu/internal-api';
import {
  confirmMeetMiraAccountFromSettings,
  type MeetMiraAccountConfirmation,
  readMeetMiraAccountConfirmation,
  withdrawMeetMiraAccount,
  withdrawMeetMiraAccountFromSettings,
} from '@tuturuuu/internal-api/meet-call';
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
import { MiraConfirmDialog } from '../call/components/mira-confirm-dialog';
import { roomMiraConsentKey } from '../call/components/room-mira-key';
import { holdSelfCapture } from '../meeting-ai/self-hold';
import { transcriptConsentKey } from '../meeting-ai/use-transcript-consent';
import { useLiveSession } from './live-session-store';
import { miraAccountConfirmationKey } from './use-mira-account-confirmation';

const incompleteWithdrawal = (error: unknown) =>
  error instanceof InternalApiError && error.code === 'withdraw_incomplete';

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
 * account statement first and turns on only after it is stored. In a call,
 * turning it off also ends what Mira is doing with this person there.
 */
export function MiraAllowSetting({
  accountId,
  meetingId,
}: {
  accountId: string;
  /** The call this person is in, if any. */
  meetingId?: string;
}) {
  const t = useTranslations('meet.mira_consent');
  const settingsT = useTranslations('meet.mira_adults');
  const locale = useLocale();
  const client = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const queryKey = miraAccountSettingsKey(accountId);
  const session = useLiveSession(meetingId ?? '', accountId);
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

  const refreshCall = () => {
    if (!meetingId) return;
    void client.invalidateQueries({ queryKey: roomMiraConsentKey(meetingId) });
    void client.invalidateQueries({
      queryKey: transcriptConsentKey(meetingId),
    });
  };
  const withdraw = useMutation({
    mutationFn: async () => {
      if (!meetingId) {
        await withdrawMeetMiraAccountFromSettings(accountId);
        return;
      }
      const view = await withdrawMeetMiraAccount(meetingId, accountId, locale);
      client.setQueryData(roomMiraConsentKey(meetingId), view);
    },
    retry: (failures, error) => failures === 0 && incompleteWithdrawal(error),
    retryDelay: 250,
    onMutate: async () => {
      if (meetingId) {
        holdSelfCapture(meetingId);
        if (session && !['idle', 'ended', 'error'].includes(session.status))
          void session.controls.stop().catch(() => undefined);
      }
      await client.cancelQueries({
        queryKey: miraAccountConfirmationKey(accountId),
      });
      const previous = client.getQueryData<AccountStatus>(queryKey);
      store(false);
      return { previous };
    },
    onError: (error, _input, context) => {
      if (context?.previous) store(context.previous.confirmed);
      toast.error(
        t(
          incompleteWithdrawal(error)
            ? 'withdraw_incomplete'
            : 'withdraw_account_failed'
        )
      );
    },
    onSettled: refreshCall,
  });
  const confirm = useMutation({
    mutationFn: () => confirmMeetMiraAccountFromSettings(accountId, locale),
    onSuccess: async () => {
      await client.cancelQueries({
        queryKey: miraAccountConfirmationKey(accountId),
      });
      store(true);
      setConfirming(false);
      refreshCall();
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
        layout="compact"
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
            <Skeleton aria-hidden className="h-5 w-9" />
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
