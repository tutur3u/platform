'use client';

import { Info, X } from '@tuturuuu/icons/lucide-static';
import { Alert, AlertDescription } from '../alert';
import { Button } from '../button';
import { useInDesktopShell } from '../../../hooks/use-desktop-shell';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  isPersonalWorkspaceNoticeDismissed,
  persistPersonalWorkspaceNoticeDismissal,
} from './personal-workspace-notice-storage';

/**
 * The personal workspace notice inside the page, for the desktop app. It
 * takes its own room above Mira, so it never covers the message box. The
 * website shows the same notice as a toast (PersonalWorkspaceToast).
 */
export function PersonalWorkspaceNotice({ wsId }: { wsId: string }) {
  const t = useTranslations('common');
  const inDesktopShell = useInDesktopShell();
  const [dismissed, setDismissed] = useState(false);

  if (!inDesktopShell || dismissed || isPersonalWorkspaceNoticeDismissed(wsId))
    return null;

  return (
    <Alert className="shrink-0" role="note" variant="info">
      <Info aria-hidden className="size-4" />
      <AlertDescription>
        <div className="flex items-start justify-between gap-3">
          <p>{t('personal_workspace_collaboration_note')}</p>
          <Button
            aria-label={t('close')}
            className="-my-1 shrink-0"
            onClick={() => {
              persistPersonalWorkspaceNoticeDismissal(wsId);
              setDismissed(true);
            }}
            size="icon"
            type="button"
            variant="ghost"
          >
            <X aria-hidden className="size-4" />
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}
