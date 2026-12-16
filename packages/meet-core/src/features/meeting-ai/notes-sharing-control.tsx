'use client';
import { useMutation } from '@tanstack/react-query';
import { updateMeetNotesSharing } from '@tuturuuu/internal-api';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { type ComponentProps, useEffect, useState } from 'react';
import { useScenarioGuardrails } from '../call/scenario-room/scenario-room-context';

/** Scenario rooms keep notes private, so they never offer sharing. */
export function NotesSharingControl(
  props: ComponentProps<typeof NotesSharingToggle>
) {
  const scenario = useScenarioGuardrails();
  if (scenario) return null;
  return <NotesSharingToggle {...props} />;
}

function NotesSharingToggle({
  wsId,
  meetingId,
  initialEnabled = false,
  onChange,
  variant = 'card',
}: {
  wsId: string;
  meetingId: string;
  initialEnabled?: boolean;
  onChange?: (enabled: boolean) => void;
  /** `row` drops the boxed surface for use inside an existing settings group. */
  variant?: 'card' | 'row';
}) {
  const t = useTranslations('meet.call');
  const settings = useTranslations('meet.settings');
  const [enabled, setEnabled] = useState(initialEnabled);
  useEffect(() => setEnabled(initialEnabled), [initialEnabled]);
  const mutation = useMutation({
    mutationFn: (shareNotesAfterMeeting: boolean) =>
      updateMeetNotesSharing(wsId, meetingId, { shareNotesAfterMeeting }),
  });
  return (
    <div
      className={cn(
        'flex items-start justify-between gap-4 text-left',
        variant === 'card' && 'rounded-xl border bg-muted/30 p-4'
      )}
    >
      <div className="space-y-1">
        <Label htmlFor="share-ended-notes">
          {settings('fields.shareNotesAfterMeeting')}
        </Label>
        <p
          className={cn(
            'max-w-sm text-muted-foreground',
            variant === 'row' ? 'text-sm' : 'text-xs'
          )}
        >
          {settings('hints.shareNotesAfterMeeting')}
        </p>
      </div>
      <Switch
        id="share-ended-notes"
        checked={enabled}
        disabled={mutation.isPending}
        onCheckedChange={(next) => {
          void mutation
            .mutateAsync(next)
            .then(() => {
              setEnabled(next);
              onChange?.(next);
            })
            .catch(() => toast.error(t('notes_sharing_failed')));
        }}
      />
    </div>
  );
}
