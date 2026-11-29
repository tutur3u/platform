'use client';

import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { upskiiRoom } from './upskii-store';

export function useUpskiiNativeNotices(meetingId: string, enabled: boolean) {
  const t = useTranslations('meet.call.upskii.native');
  useEffect(() => {
    if (
      !enabled ||
      process.env.NEXT_PUBLIC_MEET_UPSKII_NATIVE_ENABLED !== 'true'
    )
      return;
    const room = upskiiRoom(meetingId);
    let seen = room.read().nativeChanged;
    return room.subscribe(() => {
      const { nativeChanged, nativeReason } = room.read();
      if (nativeChanged === seen) return;
      seen = nativeChanged;
      if (nativeReason && nativeReason !== 'updated') {
        toast.info(t(nativeReason), {
          id: `upskii:${meetingId}:${nativeReason}`,
        });
      }
    });
  }, [enabled, meetingId, t]);
}
