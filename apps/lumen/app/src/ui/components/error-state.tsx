import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@tuturuuu/ui/dialog';
import { CatchBoundary } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useI18n } from '../i18n';
import { fileMissing } from '../lib/load-pages';
import { closeNew, useNew } from '../new-things';
import { useSettingsNavigation } from '../settings-navigation';

const reload = () => window.location.reload();

export function ErrorState({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t, errorMessage } = useI18n();
  const missing = fileMissing(error);
  return (
    <div className="flex h-full items-center justify-center p-6" role="alert">
      <div className="max-w-md space-y-4 text-center">
        <h1 className="font-semibold text-2xl">Lumen</h1>
        <p className="text-muted-foreground">{missing ? t('app.pagesMissing') : errorMessage(error)}</p>
        <Button onClick={missing ? reload : onRetry}>{t(missing ? 'app.reload' : 'app.retry')}</Button>
      </div>
    </div>
  );
}

/** In place of a page that could not be drawn at all. A new build that does this counts as one that does not work. */
export function PageFailed({ error, reset }: { error: unknown; reset: () => void }) {
  return <div data-failed="" className="h-full"><ErrorState error={error} onRetry={reset} /></div>;
}

/** Settings, or a message in its place when one of its files could not be read. The page behind it stays as it is. */
export function SettingsBoundary({ children }: { children: ReactNode }) {
  const { tab } = useSettingsNavigation();
  return <CatchBoundary getResetKey={() => tab ?? ''} errorComponent={SettingsMissing}>{children}</CatchBoundary>;
}

/** The same for what is being made over a page. */
export function NewBoundary({ children }: { children: ReactNode }) {
  const { thing } = useNew();
  return <CatchBoundary getResetKey={() => thing?.kind ?? ''} errorComponent={NewMissing}>{children}</CatchBoundary>;
}

function NewMissing({ error }: { error: unknown }) {
  const { t } = useI18n();
  const { thing } = useNew();
  if (!fileMissing(error)) throw error;
  return <PagesMissingDialog title={t('new.title')} open={Boolean(thing)} close={closeNew} />;
}

function SettingsMissing({ error }: { error: unknown }) {
  const { t } = useI18n();
  const { tab, close } = useSettingsNavigation();
  if (!fileMissing(error)) throw error;
  return <PagesMissingDialog title={t('nav.settings')} open={Boolean(tab)} close={close} />;
}

function PagesMissingDialog({ title, open, close }: { title: string; open: boolean; close: () => void }) {
  const { t } = useI18n();
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) close(); }}>
      <DialogContent className="max-w-sm">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{t('app.pagesMissing')}</DialogDescription>
        <Button onClick={reload}>{t('app.reload')}</Button>
      </DialogContent>
    </Dialog>
  );
}
