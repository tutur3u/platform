'use client';

import { isInDesktopShell } from '../../../hooks/use-desktop-shell';
import { toast } from '../sonner';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import {
  isPersonalWorkspaceNoticeDismissed,
  persistPersonalWorkspaceNoticeDismissal,
} from './personal-workspace-notice-storage';

const TOAST_ID = 'personal-workspace-collaboration-notice';

export function PersonalWorkspaceToast({ wsId }: { wsId: string }) {
  const t = useTranslations('common');

  useEffect(() => {
    if (isPersonalWorkspaceNoticeDismissed(wsId)) return;
    // The desktop app shows this notice in the page (PersonalWorkspaceNotice).
    if (isInDesktopShell()) return;

    toast.info(t('personal_workspace_collaboration_note'), {
      closeButton: true,
      dismissible: true,
      duration: Number.POSITIVE_INFINITY,
      id: TOAST_ID,
      onDismiss: () => persistPersonalWorkspaceNoticeDismissal(wsId),
    });
  }, [t, wsId]);

  return null;
}
