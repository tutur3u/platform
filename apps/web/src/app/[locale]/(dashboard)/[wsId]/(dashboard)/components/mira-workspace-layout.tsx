'use client';
import { useInDesktopShell } from '@tuturuuu/ui/hooks/use-desktop-shell';
import { cn } from '@tuturuuu/utils/format';
import { lazy, type ReactNode, Suspense } from 'react';
import { useMiraWorkspace } from './mira-workspace-state';

const MiraArtifactPanel = lazy(() =>
  import('./mira-artifact-panel').then(({ MiraArtifactPanel }) => ({
    default: MiraArtifactPanel,
  }))
);

export function MiraWorkspaceLayout({ children }: { children: ReactNode }) {
  const workspace = useMiraWorkspace();
  const inDesktopShell = useInDesktopShell();
  const count = workspace?.artifacts.length ?? 0;
  const automatic = workspace?.layout === 'auto';
  const grid = count > 1 && workspace?.layout === 'grid';
  const vertical = workspace?.layout === 'vertical';
  const artifactPanels = workspace?.artifacts.map((artifact) => (
    <Suspense
      fallback={
        <section
          aria-hidden
          className="min-h-0 animate-pulse rounded-xl border bg-card"
        />
      }
      key={`${artifact.wsId}:${artifact.kind}`}
    >
      <MiraArtifactPanel artifact={artifact} />
    </Suspense>
  ));
  return (
    <div
      className={cn(
        'relative z-10 grid min-h-0 min-w-0 flex-1 gap-3 overflow-y-auto overflow-x-hidden',
        grid && count === 2 && '@3xl:[&>section:last-child]:col-span-2',
        count === 0
          ? 'grid-cols-1 grid-rows-1'
          : automatic
            ? '@3xl:grid-cols-[minmax(20rem,0.7fr)_minmax(0,2fr)] grid-cols-1 @3xl:grid-rows-1 grid-rows-[minmax(20rem,0.7fr)_minmax(24rem,2fr)]'
            : grid
              ? '@3xl:auto-rows-auto auto-rows-[minmax(26rem,1fr)] @3xl:grid-cols-2 grid-cols-1 @3xl:grid-rows-2'
              : vertical
                ? 'grid-cols-1 @3xl:grid-rows-2 grid-rows-[minmax(26rem,1fr)_minmax(20rem,1fr)]'
                : '@3xl:grid-cols-2 grid-cols-1 @3xl:grid-rows-1 grid-rows-[minmax(26rem,1fr)_minmax(20rem,1fr)]'
      )}
    >
      <div
        className={cn(
          'relative flex min-h-0 min-w-0 flex-col overflow-hidden',
          // The desktop app draws the frame, so a page of one part needs none.
          !(inDesktopShell && count === 0) &&
            '@lg:p-3 rounded-xl border bg-card/60 p-2'
        )}
      >
        {children}
      </div>
      {grid
        ? artifactPanels
        : count > 0 && (
            <div
              className={cn(
                'grid min-h-0 min-w-0 auto-rows-fr gap-3',
                automatic && count > 1 && '@5xl:grid-cols-2',
                automatic &&
                  count === 3 &&
                  '@5xl:[&>section:last-child]:col-span-2'
              )}
            >
              {artifactPanels}
            </div>
          )}
    </div>
  );
}
