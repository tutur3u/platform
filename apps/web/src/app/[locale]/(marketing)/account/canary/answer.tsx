'use client';

import { useMutation } from '@tanstack/react-query';
import { InternalApiError } from '@tuturuuu/internal-api';
import { answerCanaryInvitation } from '@tuturuuu/internal-api/canary-invitation';
import { Button } from '@tuturuuu/ui/button';

type Copy = Record<
  | 'accept'
  | 'accepted'
  | 'decline'
  | 'description'
  | 'ends'
  | 'failed'
  | 'left'
  | 'privacy'
  | 'reload'
  | 'saving'
  | 'stop'
  | 'unavailable',
  string
>;

export function CanaryInvitationAnswer({
  enabled,
  invitation: { id, endsAt, accepted },
  locale,
  copy,
}: {
  enabled: boolean;
  invitation: { id: string; endsAt: string; accepted: boolean };
  locale: string;
  copy: Copy;
}) {
  const answer = useMutation({
    mutationFn: (action: 'accept' | 'leave') =>
      answerCanaryInvitation({ action, id }),
  });
  if (answer.error instanceof InternalApiError && answer.error.status === 428) {
    return <p role="alert">{copy.reload}</p>;
  }
  const gone =
    answer.error instanceof InternalApiError && answer.error.status === 409;
  const outcome = answer.data?.outcome;
  if (outcome === 'left' || gone) {
    return <p role="status">{gone ? copy.unavailable : copy.left}</p>;
  }

  const isAccepted = accepted || outcome === 'accepted';
  // The end is kept to the day, in UTC, so everybody reads the same date.
  const end = new Intl.DateTimeFormat(locale, {
    dateStyle: 'long',
    timeZone: 'UTC',
  }).format(new Date(endsAt));

  return (
    <div className="space-y-4">
      {enabled && (
        <p role={outcome ? 'status' : undefined}>
          {isAccepted ? copy.accepted : copy.description}
        </p>
      )}
      <p className="text-muted-foreground text-sm">{copy.privacy}</p>
      <p className="flex flex-wrap gap-x-1 text-muted-foreground text-sm">
        <span>{copy.ends}</span>
        <time dateTime={endsAt}>{end}</time>
      </p>
      <div className="flex flex-wrap gap-2">
        {enabled && !isAccepted && (
          <Button
            disabled={answer.isPending}
            onClick={() => answer.mutate('accept')}
          >
            {answer.isPending ? copy.saving : copy.accept}
          </Button>
        )}
        <Button
          disabled={answer.isPending}
          onClick={() => answer.mutate('leave')}
          variant="outline"
        >
          {isAccepted
            ? answer.isPending
              ? copy.saving
              : copy.stop
            : copy.decline}
        </Button>
      </div>
      {answer.isError && (
        <p className="text-destructive text-sm" role="alert">
          {copy.failed}
        </p>
      )}
    </div>
  );
}
