'use client';

import type { MeetAiSession } from '@tuturuuu/internal-api';
import { MissingNotesAction } from '@tuturuuu/meet-core/features/meeting-ai/missing-notes-action';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';

/** Host-only finish and retry controls, matching the in-call panel rules. */
export function NotesHostActions({
  sessions,
  busy,
  onFinish,
  onError,
}: {
  sessions: MeetAiSession[];
  busy: boolean;
  onFinish: (sessionId: string) => Promise<unknown>;
  onError: (error: unknown) => void;
}) {
  const t = useTranslations('meet.ai');
  const active = sessions.find((session) => !session.ended_at);
  return (
    <>
      {active ? (
        <Button
          disabled={busy}
          variant="secondary"
          onClick={() => void onFinish(active.id).catch(onError)}
        >
          {t('finish')}
        </Button>
      ) : null}
      <MissingNotesAction
        sessions={sessions}
        busy={busy}
        finish={onFinish}
        onError={onError}
        variant="secondary"
        size="default"
      />
    </>
  );
}
