'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getCurrentUserAiDataConsent,
  updateCurrentUserAiDataConsent,
} from '@tuturuuu/internal-api/user-ai-data-consent';
import { Button } from '@tuturuuu/ui/button';
import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import { SettingsSection } from '@tuturuuu/ui/custom/settings-section';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useMiraSoulScope } from '@/components/mira-soul-scope';

// This version identifies the disclosure displayed below.
const policyVersion = '2026-11-28';

export function MiraDataConsentSettings({ userId }: { userId: string }) {
  const t = useTranslations('mira-data-consent');
  const client = useQueryClient();
  const scope = useMiraSoulScope();
  const queryKey = ['mira-ai-data-consent', userId, scope?.sessionRevision];
  const actorScope = () => {
    if (!scope || scope.actorId !== userId)
      throw new Error('Consent scope unavailable');
    scope.check(scope.epoch);
    return scope;
  };
  const consent = useQuery({
    queryKey,
    enabled: scope?.actorId === userId,
    queryFn: async () => {
      const lease = actorScope();
      const epoch = lease.epoch;
      const decision = await getCurrentUserAiDataConsent(
        userId,
        lease.controller.signal
      );
      lease.check(epoch);
      return decision;
    },
  });
  const update = useMutation({
    mutationFn: async (granted: boolean) => {
      const lease = actorScope();
      const epoch = lease.epoch;
      const decision = await updateCurrentUserAiDataConsent(
        userId,
        lease.controller.signal,
        {
          granted,
          policyVersion,
        }
      );
      lease.check(epoch);
      return { decision, epoch };
    },
    onMutate: () => client.cancelQueries({ queryKey }),
    onSuccess: ({ decision, epoch }) => {
      if (scope?.active && scope.epoch === epoch)
        client.setQueryData(queryKey, decision);
    },
    onError: () => {
      if (!scope?.active) return;
      toast.error(t('save_error'));
      void client.invalidateQueries({ queryKey });
    },
  });

  if (scope?.actorId !== userId) return null;

  return (
    <SettingsSection title={t('title')}>
      <SettingItemTab
        title={t('label')}
        description={t.rich('disclosure', {
          privacy: (text) => (
            <Link href="/privacy" className="underline">
              {text}
            </Link>
          ),
        })}
      >
        {consent.isError ? (
          <Button
            variant="outline"
            disabled={consent.isFetching}
            onClick={() => void consent.refetch()}
          >
            {t('retry')}
          </Button>
        ) : (
          <Switch
            aria-label={t('label')}
            checked={
              consent.data?.granted === true &&
              consent.data.policyVersion === policyVersion
            }
            disabled={!consent.data || consent.isFetching || update.isPending}
            onCheckedChange={(granted) => update.mutate(granted)}
          />
        )}
      </SettingItemTab>
    </SettingsSection>
  );
}
