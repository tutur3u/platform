'use client';

import { Settings2, Sparkles } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useOpenCallSettings } from '../call/components/call-settings-link';
import { useMiraEnableOpener } from './mira-enable-request';
import { MiraRequestFixButton } from './mira-request-fix-button';
import { useMiraWorkspaceTerms } from './mira-workspace-terms';
import { MIRA_SETTINGS_TAB } from './use-mira-audience';

const messages = {
  owner: 'workspace_off',
  'read-only': 'owner_needed',
  accepted: 'allowed',
  unknown: 'terms_needed',
} as const;

/**
 * Shown where Mira is refused because the meeting workspace has not accepted
 * the current Mira terms. In a call the workspace owner opens the Mira
 * dialog, which shows the declaration and terms and takes every missing
 * step at once; the Mira settings stay one click away. Everyone else learns
 * that the owner has to allow it.
 */
export function MiraWorkspaceOff({
  wsId,
  meetingId,
  onFixed,
  className,
}: {
  wsId?: string;
  meetingId?: string;
  onFixed?: () => void;
  className?: string;
}) {
  const t = useTranslations('meet.mira_adults');
  const openSettings = useOpenCallSettings();
  const openEnable = useMiraEnableOpener();
  const terms = useMiraWorkspaceTerms(wsId);
  const owner = terms.state === 'owner';
  return (
    <div className={cn('grid justify-items-start gap-2', className)}>
      <p>{t(messages[terms.state])}</p>
      {owner && (openEnable || openSettings) ? (
        <div className="flex flex-wrap gap-2">
          {openEnable ? (
            <Button
              type="button"
              shape="pill"
              className="min-h-11"
              data-testid="meet-mira-quick-fix"
              data-fix="accept"
              onClick={() =>
                openEnable({
                  ...(meetingId ? { meetingId } : {}),
                  reason: 'workspace',
                  ...(onFixed ? { onEnabled: async () => onFixed() } : {}),
                })
              }
            >
              <Sparkles aria-hidden className="size-4" />
              {t('allow')}
            </Button>
          ) : null}
          {openSettings ? (
            <Button
              type="button"
              variant="outline"
              shape="pill"
              className="min-h-11"
              onClick={() => openSettings(MIRA_SETTINGS_TAB)}
            >
              <Settings2 className="size-4" />
              {t('accept_workspace_terms')}
            </Button>
          ) : null}
        </div>
      ) : terms.state === 'read-only' && openEnable ? (
        <MiraRequestFixButton />
      ) : null}
    </div>
  );
}
