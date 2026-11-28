import { Button } from '@tuturuuu/ui/button';
import type { ReactNode } from 'react';
import {
  createWorldsTranslator,
  type WorldsLocale,
} from '../../i18n/messages.ts';
import { LockIcon } from './icons.tsx';
import {
  WORLDS_WEB_HOME_PATH,
  withWorldsLocale,
  worldsSectionHref,
} from './paths.ts';

export type WorldsFlagGateProps = {
  locale: WorldsLocale;
  /** Whether the consolidated Worlds sections are enabled for this viewer. */
  consolidationEnabled: boolean;
  children: ReactNode;
};

export function WorldsFlagGate({
  locale,
  consolidationEnabled,
  children,
}: WorldsFlagGateProps) {
  if (consolidationEnabled) return children;
  const t = createWorldsTranslator(locale);
  return (
    <section
      aria-labelledby="worlds-flag-gate-title"
      data-testid="worlds-flag-gate"
      className="mx-auto mt-8 flex w-full max-w-md flex-col items-center gap-3 rounded-lg border border-border bg-card px-6 py-10 text-center text-card-foreground shadow-elevation-1"
    >
      <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <LockIcon className="size-5" />
      </span>
      <h1
        id="worlds-flag-gate-title"
        className="font-semibold text-lg tracking-tight"
      >
        {t('shell.flag_gate.title')}
      </h1>
      <p className="text-muted-foreground text-sm">
        {t('shell.flag_gate.description')}
      </p>
      <div className="mt-2 flex flex-wrap justify-center gap-2">
        <Button asChild>
          <a href={withWorldsLocale(worldsSectionHref('explore'), locale)}>
            {t('shell.flag_gate.explore_cta')}
          </a>
        </Button>
        <Button asChild variant="outline">
          <a href={WORLDS_WEB_HOME_PATH}>{t('common.home')}</a>
        </Button>
      </div>
    </section>
  );
}
