'use client';
import { Loader2, Plus } from '@tuturuuu/icons';
import {
  createWorkspaceMeeting,
  InternalApiError,
} from '@tuturuuu/internal-api';
import { Button, type ButtonProps } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { encodeRoomCode } from '../lib/room-code';
import { useHydrated } from '../prejoin/use-hydrated';

/**
 * Starts an instant meeting in the same workspace. The create route checks
 * hosting eligibility, so a refusal only shows the existing failure toast.
 */
export function NewMeetingButton({
  wsId,
  hostName,
  disabled,
  variant = 'outline',
  size = 'sm',
  className,
}: {
  wsId: string;
  /** The host's display name, for the default title of the new meeting. */
  hostName?: string;
  disabled?: boolean;
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
  className?: string;
}) {
  const t = useTranslations('meet');
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  // Busy until hydration, so a press on the server HTML is never dropped.
  const hydrated = useHydrated();
  const pending = busy || !hydrated;
  const start = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const response = await createWorkspaceMeeting<{
        meeting: { id: string };
      }>(wsId, {
        name: hostName?.trim()
          ? t('meetings.default_title', { name: hostName.trim() })
          : t('meetings.untitled'),
        time: new Date().toISOString(),
      });
      router.push(`/r/${encodeRoomCode(response.meeting.id)}`);
    } catch (error) {
      toast.error(
        t(
          error instanceof InternalApiError && error.status === 401
            ? 'collaboration.unavailable_sign_in'
            : 'meetings.create_failed'
        )
      );
      setBusy(false);
    }
  };
  return (
    <Button
      variant={variant}
      size={size}
      className={className}
      aria-busy={pending}
      data-hydrated={hydrated ? 'true' : 'false'}
      disabled={disabled || pending}
      onClick={() => void start()}
    >
      {pending ? (
        <Loader2
          aria-hidden
          className="size-4 animate-spin motion-reduce:animate-none"
        />
      ) : (
        <Plus className="size-4" />
      )}
      {t('call.new_meeting')}
    </Button>
  );
}
