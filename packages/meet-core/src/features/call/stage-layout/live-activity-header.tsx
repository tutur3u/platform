'use client';

import { Send } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useLiveActivities } from '../hooks/use-live-activities';

/**
 * A live activity's own header action: Send invite again, for whoever runs
 * it. Closing, for this person or for everyone, is the pane's X at the end of
 * the header. Renders nothing for an activity that is not live or for someone
 * who does not run it.
 */
export function LiveActivityHeader({
  activityId,
  title,
}: {
  activityId: string;
  title: string;
}) {
  const t = useTranslations('meet.call.activities');
  const live = useLiveActivities();
  const [busy, setBusy] = useState(false);
  const entry = live?.entryOf(activityId);
  if (!live || !entry || !live.canRun(entry)) return null;
  const invite = () => {
    setBusy(true);
    live
      .inviteLiveActivity(activityId)
      .then(() => toast(t('invite_sent', { name: title })))
      .catch(() => toast.error(t('invite_failed', { name: title })))
      .finally(() => setBusy(false));
  };
  return (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      shape="pill"
      className="size-8 shrink-0 pointer-coarse:size-11"
      aria-label={t('invite_again')}
      title={t('invite_again')}
      disabled={busy}
      onClick={invite}
    >
      <Send aria-hidden="true" className="size-4" />
    </Button>
  );
}
