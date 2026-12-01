'use client';

import { BellRing, Check } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import {
  type MiraFixBlocker,
  requestMiraFix,
  useMiraFixRequested,
} from '../call/lib/mira-fix-request';

/**
 * For people who cannot change the setting that blocks Mira: asks the
 * workspace owners, admins and staff in the room to fix it, once per five
 * minutes from this device.
 */
export function MiraRequestFixButton({
  blocker = 'workspace_terms',
}: {
  blocker?: MiraFixBlocker;
}) {
  const t = useTranslations('meet.ai_refusal');
  const requested = useMiraFixRequested(blocker);
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      data-testid="meet-mira-quick-fix"
      data-fix="request"
      disabled={requested}
      onClick={() => {
        if (requestMiraFix(blocker)) toast.success(t('fix_requested'));
      }}
    >
      {requested ? (
        <Check aria-hidden className="size-4" />
      ) : (
        <BellRing aria-hidden className="size-4" />
      )}
      {t(requested ? 'fix_requested_short' : 'request_fix')}
    </Button>
  );
}
