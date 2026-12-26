import { Badge } from '@tuturuuu/ui/badge';
import type { ReactNode } from 'react';
import {
  createWorldsTranslator,
  type WorldsLocale,
} from '../../i18n/messages.ts';
import { ExploreIcon, WorkspaceIcon } from './icons.tsx';
import {
  type WorldsSectionId,
  withWorldsLocale,
  worldsSectionHref,
} from './paths.ts';
import { WorldsPreferenceControls } from './WorldsPreferenceControls.tsx';
import { WorldsSectionNav } from './WorldsSectionNav.tsx';

export type WorldsShellProps = {
  locale: WorldsLocale;
  activeSection: WorldsSectionId;
  /** The current path and search, used for the language links. */
  currentHref?: string;
  /** Shows the staff preview badge while a section is flag-gated. */
  preview?: boolean;
  /** The active workspace; omitted when Worlds runs outside one. */
  workspaceName?: string | null;
  children: ReactNode;
};

export function WorldsShell({
  locale,
  activeSection,
  currentHref,
  preview = false,
  workspaceName,
  children,
}: WorldsShellProps) {
  const t = createWorldsTranslator(locale);
  const href = currentHref ?? worldsSectionHref(activeSection);
  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <a
        href="#worlds-main"
        className="sr-only rounded-md bg-background font-medium text-sm focus-visible:not-sr-only focus-visible:absolute focus-visible:top-2 focus-visible:left-2 focus-visible:z-30 focus-visible:px-3 focus-visible:py-2 focus-visible:ring-2 focus-visible:ring-ring"
      >
        {t('shell.skip_to_content')}
      </a>
      <header
        data-slot="worlds-top-bar"
        className="sticky top-0 z-20 border-border border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80"
      >
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2 md:flex-nowrap md:px-6">
          <a
            data-shell-brand=""
            href={withWorldsLocale(worldsSectionHref('hub'), locale)}
            className="inline-flex items-center gap-2 rounded-md font-semibold text-base tracking-tight focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="grid size-8 place-items-center rounded-lg bg-primary text-primary-foreground">
              <ExploreIcon className="size-5" />
            </span>
            {t('shell.brand')}
          </a>
          {preview && (
            <Badge variant="secondary" data-testid="worlds-preview-badge">
              {t('common.staff_preview')}
            </Badge>
          )}
          <WorldsSectionNav t={t} locale={locale} active={activeSection} />
          <div className="ml-auto flex items-center gap-2">
            {workspaceName !== undefined && (
              <span
                className="hidden max-w-48 items-center gap-1.5 truncate text-muted-foreground text-sm sm:inline-flex"
                title={t('common.workspace')}
              >
                <WorkspaceIcon className="size-4 shrink-0" />
                <span className="sr-only">{t('common.workspace')}: </span>
                <span className="truncate">
                  {workspaceName || t('common.personal_workspace')}
                </span>
              </span>
            )}
            <WorldsPreferenceControls
              t={t}
              locale={locale}
              currentHref={href}
            />
          </div>
        </div>
      </header>
      <main
        id="worlds-main"
        tabIndex={-1}
        className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 py-6 outline-none md:px-6 md:py-8"
      >
        {children}
      </main>
    </div>
  );
}
