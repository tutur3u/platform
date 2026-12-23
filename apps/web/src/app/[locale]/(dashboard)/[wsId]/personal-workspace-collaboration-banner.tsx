'use client';

import { isInDesktopShell } from '@tuturuuu/ui/hooks/use-desktop-shell';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import {
  isPersonalWorkspaceNoticeDismissed,
  persistPersonalWorkspaceNoticeDismissal,
} from './personal-workspace-notice-storage';

const TOAST_ID = 'personal-workspace-collaboration-notice';

export function PersonalWorkspaceCollaborationBanner() {
  const t = useTranslations('common');

  useEffect(() => {
    if (isPersonalWorkspaceNoticeDismissed()) return;
    // The desktop app shows this notice in the page (PersonalWorkspaceNotice).
    if (isInDesktopShell()) return;

    toast.info(t('personal_workspace_collaboration_note'), {
      closeButton: true,
      dismissible: true,
      duration: Number.POSITIVE_INFINITY,
      id: TOAST_ID,
      onDismiss: persistPersonalWorkspaceNoticeDismissal,
    });
  }, [t]);

  return null;
}
