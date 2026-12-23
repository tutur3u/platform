'use client';

import { useMutation } from '@tanstack/react-query';
import { setWorkspacePublicCredits } from '@tuturuuu/internal-api/external-project-credits';
import { Badge } from '@tuturuuu/ui/badge';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

type Props = {
  /** Shown before the switch is used, so people see what becomes public. */
  address: string;
  initialEnabled: boolean;
  project: string;
  wsId: string;
};

export default function PublicCreditsSettings({
  address,
  initialEnabled,
  project,
  wsId,
}: Props) {
  const t = useTranslations('ws-settings.public_credits');
  const router = useRouter();
  const [enabled, setEnabled] = useState(initialEnabled);
  const { isPending, mutate } = useMutation({
    mutationFn: (next: boolean) =>
      setWorkspacePublicCredits(wsId, {
        enabled: next,
        expectedProject: project,
      }),
    onError: () => toast.error(t('save_error')),
    onSuccess: (_result, next) => {
      setEnabled(next);
      toast.success(next ? t('turned_on') : t('turned_off'));
      router.refresh();
    },
  });

  return (
    <section className="flex flex-col rounded-lg border border-border bg-foreground/5 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-bold text-2xl text-foreground">{t('title')}</h2>
          <p
            className="mt-2 max-w-2xl text-foreground/70 text-sm"
            id="public-credits-description"
          >
            {t('description')}
          </p>
        </div>
        <Badge variant={enabled ? 'default' : 'secondary'}>
          {enabled ? t('on_badge') : t('off_badge')}
        </Badge>
      </div>

      <div className="mt-6 flex items-start justify-between gap-4 rounded-lg border bg-background p-4">
        <div className="min-w-0">
          <Label htmlFor="public-credits-enabled">{t('enable_label')}</Label>
          <p className="mt-1 text-muted-foreground text-sm">
            {t('address_label')}
          </p>
          <p className="mt-1 break-all font-mono text-muted-foreground text-xs">
            {address}
          </p>
        </div>
        <Switch
          aria-describedby="public-credits-description"
          checked={enabled}
          disabled={isPending}
          id="public-credits-enabled"
          onCheckedChange={(next) => mutate(next)}
        />
      </div>
    </section>
  );
}
