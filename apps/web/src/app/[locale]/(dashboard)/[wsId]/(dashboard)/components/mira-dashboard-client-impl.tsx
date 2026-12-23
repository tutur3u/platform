'use client';

import { useInDesktopShell } from '@tuturuuu/ui/hooks/use-desktop-shell';
import { cn } from '@tuturuuu/utils/format';
import { resolveUserDisplayName } from '@tuturuuu/utils/name-helper';
import dynamic from 'next/dynamic';
import type { ComponentType } from 'react';
import { useEffect, useState } from 'react';
import { useMiraSoul } from '../hooks/use-mira-soul';
import type { MiraChatPanelProps } from './mira-chat-panel';
import type { MiraDashboardClientProps } from './mira-dashboard-client-types';
import { MiraWorkspaceLayout } from './mira-workspace-layout';

function ContextSelectorLoading() {
  // The desktop app usually shows no selector here, so it reserves no room.
  if (useInDesktopShell()) return null;
  return <div className="h-8 w-28 animate-pulse rounded-md bg-foreground/5" />;
}

const MiraWorkspaceContextSelector = dynamic(
  () =>
    import('./mira-workspace-context-selector').then(
      (module) => module.MiraWorkspaceContextSelector
    ),
  {
    ssr: false,
    loading: ContextSelectorLoading,
  }
);

function MiraChatPanelLoading() {
  return (
    <div className="flex min-h-0 flex-1 animate-pulse flex-col rounded-lg bg-foreground/5" />
  );
}

function useMiraChatPanelComponent() {
  const [MiraChatPanel, setMiraChatPanel] =
    useState<ComponentType<MiraChatPanelProps> | null>(null);

  useEffect(() => {
    let active = true;

    void import('./mira-chat-panel').then((module) => {
      if (active) setMiraChatPanel(() => module.default);
    });

    return () => {
      active = false;
    };
  }, []);

  return MiraChatPanel;
}

function FullscreenGradientBg() {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      {/* Blob 1 — top-left, purple-indigo */}
      <div
        className="absolute -top-32 -left-32 h-150 w-150 animate-[mira-blob_18s_ease-in-out_infinite] rounded-full opacity-[0.12] blur-[120px] dark:opacity-[0.07]"
        style={{
          background:
            'radial-gradient(circle, var(--color-dynamic-purple) 0%, var(--color-dynamic-indigo) 100%)',
        }}
      />
      {/* Blob 2 — bottom-right, cyan-blue */}
      <div
        className="absolute -right-40 -bottom-40 h-125 w-125 animate-[mira-blob_22s_ease-in-out_infinite_reverse] rounded-full opacity-[0.10] blur-[100px] dark:opacity-[0.06]"
        style={{
          background:
            'radial-gradient(circle, var(--color-dynamic-cyan) 0%, var(--color-dynamic-blue) 100%)',
        }}
      />
      {/* Blob 3 — center-right, pink-rose */}
      <div
        className="absolute top-1/3 right-1/4 h-100 w-100 animate-[mira-blob_15s_ease-in-out_2s_infinite] rounded-full opacity-[0.08] blur-[90px] dark:opacity-[0.05]"
        style={{
          background:
            'radial-gradient(circle, var(--color-dynamic-pink) 0%, var(--color-dynamic-rose) 100%)',
        }}
      />
    </div>
  );
}

export default function MiraDashboardClientImpl({
  currentUser,
  initialAssistantName,
  isPersonalWorkspace,
  wsId,
}: MiraDashboardClientProps) {
  const { data: soul } = useMiraSoul();
  const assistantName =
    soul?.name?.trim() || initialAssistantName?.trim() || 'Mira';
  const MiraChatPanel = useMiraChatPanelComponent();
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [chatPanelResetKey, setChatPanelResetKey] = useState(0);
  const inDesktopShell = useInDesktopShell();

  return (
    <div
      className={cn(
        '@container relative flex flex-col overflow-hidden',
        isFullscreen
          ? 'fixed inset-0 z-50 bg-background px-3 pt-[max(0.75rem,env(safe-area-inset-top,0px))] pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:px-4 sm:pt-[max(1rem,env(safe-area-inset-top,0px))] sm:pb-[max(1rem,env(safe-area-inset-bottom,0px))]'
          : 'min-h-[20rem] flex-1'
      )}
    >
      {/* Animated gradient backdrop in fullscreen */}
      {isFullscreen && <FullscreenGradientBg />}

      <MiraWorkspaceLayout>
        {MiraChatPanel ? (
          <MiraChatPanel
            key={`${wsId}-${chatPanelResetKey}`}
            wsId={wsId}
            assistantName={assistantName}
            userName={
              resolveUserDisplayName(currentUser, { emailLocalPart: true }) ||
              undefined
            }
            userAvatarUrl={currentUser.avatar_url}
            userId={currentUser.id}
            homeGlance={inDesktopShell}
            isFullscreen={isFullscreen}
            onToggleFullscreen={() => setIsFullscreen((prev) => !prev)}
            onResetPanelState={() =>
              setChatPanelResetKey((current) => current + 1)
            }
            workspaceContextBadge={(voiceActive) => (
              <MiraWorkspaceContextSelector
                // The desktop app names the workspace of the page above it and
                // has this choice in the message box, but not during Live.
                hideWhenPersonal={
                  inDesktopShell && isPersonalWorkspace && !voiceActive
                }
                wsId={wsId}
              />
            )}
          />
        ) : (
          <MiraChatPanelLoading />
        )}
      </MiraWorkspaceLayout>
    </div>
  );
}
