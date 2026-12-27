import { FlaskConical, FolderTree, Trash2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@tuturuuu/ui/dialog';
import { lazy, Suspense, useEffect, useState } from 'react';
import { useI18n } from '../../i18n';
import { loadPages } from '../../lib/load-pages';
import { takeAbout, useSampleHere, useSamplePack } from '../../samples-api';
import { useSamplesOpen } from '../../samples-open';
import { chatAbout } from '../../window-chat';
import { DeleteProject } from '../project-delete';
import { projectHref } from '../project-settings';

const SamplePacks = lazy(() => loadPages().then(({ SamplePacks }) => ({ default: SamplePacks })));
const PackExplorer = lazy(() => loadPages().then(({ PackExplorer }) => ({ default: PackExplorer })));

/** The collections, wherever they were asked for. */
export function SampleWindow() {
  const [open, setOpen] = useSamplesOpen();
  return open !== undefined && <Suspense fallback={null}><SamplePacks open={open} onOpenChange={setOpen} /></Suspense>;
}

/** Stands above every page of a project with made-up files, so nobody takes them for their own. */
export function SampleStrip() {
  const { t, language } = useI18n();
  const pack = useSamplePack();
  const notice = pack?.notice?.[language];
  const { here, own, root } = useSampleHere();
  const [leaving, setLeaving] = useState(false);
  /** Drawn from its first use on. */
  const [files, setFiles] = useState<boolean>();
  const project = here?.id;
  useEffect(() => {
    // Somebody asked for it in another project, where this chat could not begin.
    const record = project && takeAbout(project);
    if (record) chatAbout({ type: 'record', id: record });
  }, [project]);
  if (!here) return null;
  return (
    <div role="note" className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-0.5 border-b bg-muted px-4 py-1 text-sm">
      <FlaskConical aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <p className="min-w-0 flex-1 basis-52"><strong className="font-medium">{t('samples.strip')}</strong> {notice ?? t('samples.madeUp')}</p>
      <span className="flex flex-wrap">
        {pack && <Button size="sm" variant="ghost" className="h-8" onClick={() => setFiles(true)}><FolderTree aria-hidden="true" />{t('samples.pack.see')}</Button>}
        {own && <Button asChild size="sm" variant="ghost" className="h-8"><a href={projectHref(own.id, root)}>{t('samples.own', { name: own.name })}</a></Button>}
        {own && <Button size="sm" variant="ghost" className="h-8" onClick={() => setLeaving(true)}><Trash2 aria-hidden="true" />{t('samples.remove')}</Button>}
      </span>
      {pack && files !== undefined && <Suspense fallback={null}><PackExplorer pack={pack} open={files} onClose={() => setFiles(false)} /></Suspense>}
      <Dialog open={leaving} onOpenChange={setLeaving}>
        <DialogContent data-asks="" className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('spaces.deleteTitle', { name: here.name })}</DialogTitle>
            <DialogDescription className="sr-only">{t('spaces.deleteStops')}</DialogDescription>
          </DialogHeader>
          <DeleteProject target={{ id: here.id, name: here.name }} onCancel={() => setLeaving(false)} onDeleted={() => window.location.assign(projectHref(own!.id, root))} />
        </DialogContent>
      </Dialog>
    </div>
  );
}
