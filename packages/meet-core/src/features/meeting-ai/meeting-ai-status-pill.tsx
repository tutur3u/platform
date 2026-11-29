'use client';

import { Badge } from '@tuturuuu/ui/badge';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import type { MeetingAiStatus } from './meeting-ai-status';

export type MeetingAiPill = 'live' | 'paused' | 'off';

/**
 * Whether audio is being transcribed right now. Loading and starting have no
 * answer yet, so they show no pill.
 */
export function meetingAiPill(status: MeetingAiStatus): MeetingAiPill | null {
  switch (status.kind) {
    case 'loading':
    case 'starting':
      return null;
    case 'live':
      return 'live';
    case 'paused':
    case 'detached':
      return 'paused';
    case 'failed':
      // A credit refusal stops capture but leaves the session open.
      return status.session && !status.session.ended_at ? 'paused' : 'off';
    case 'blocked':
    case 'idle':
    case 'processing':
    case 'ready':
      return 'off';
  }
}

const tone: Record<MeetingAiPill, { badge: string; dot: string }> = {
  live: {
    badge: 'border-dynamic-red/30 bg-dynamic-red/10 text-dynamic-red',
    dot: 'bg-dynamic-red motion-safe:animate-pulse',
  },
  paused: {
    badge: 'border-dynamic-yellow/30 bg-dynamic-yellow/10 text-dynamic-yellow',
    dot: 'bg-dynamic-yellow',
  },
  off: {
    badge: 'border-border bg-muted text-muted-foreground',
    dot: 'bg-muted-foreground',
  },
};

/** Live, Paused or Off, beside the panel title. */
export function MeetingAiStatusPill({ status }: { status: MeetingAiStatus }) {
  const t = useTranslations('meet.ai');
  const pill = meetingAiPill(status);
  if (!pill) return null;
  return (
    <Badge
      variant="outline"
      data-state={pill}
      // oxlint-disable-next-line shadcn/no-restyle, shadcn/require-static-classes -- pin-2c follow-up: design-preserving refactor
      className={cn('gap-1.5 rounded-full', tone[pill].badge)}
    >
      <span
        aria-hidden
        className={cn('size-1.5 rounded-full', tone[pill].dot)}
      />
      {t(`pill_${pill}`)}
    </Badge>
  );
}
