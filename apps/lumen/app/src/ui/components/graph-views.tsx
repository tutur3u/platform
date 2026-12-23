import { Bookmark, Check, ImageDown, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { toast } from '@tuturuuu/ui/sonner';
import { cn } from '@tuturuuu/utils/format';
import { useState } from 'react';
import { useI18n } from '../i18n';
import { addView, type GraphState, isShown, LONGEST_NAME, readViews, type SavedView } from '../lib/graph-saved';
import { readPreference, writePreference } from '../preferences';
import { GraphButton } from './graph-row';

const KEY = 'lumen.graph.views';

/** Views someone kept under a name, and the map as an image, behind one button. */
export function GraphViews({ now, onShow, onImage, compact }: {
  /** In the row over the full-screen graph. */
  compact?: boolean;
  now: GraphState;
  onShow: (view: SavedView) => void;
  /** Saves what is on the screen as an image. */
  onImage: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [views, setViews] = useState(() => readViews(readPreference(KEY)));
  const [name, setName] = useState('');
  const [asking, setAsking] = useState(false);
  const keep = (next: SavedView[]) => { setViews(next); writePreference(KEY, JSON.stringify(next)); };
  const save = () => {
    const title = name.trim();
    if (!title) return;
    const next = addView(views, { ...now, name: title });
    if (!next) { toast.error(t('graph.viewsFull')); return; }
    keep(next);
    setName('');
    toast.success(t('graph.viewSaved', { name: title }));
  };
  const remove = (view: SavedView) => {
    keep(views.filter((item) => item !== view));
    toast.success(t('graph.viewRemoved', { name: view.name }), {
      action: { label: t('relationships.undo'), onClick: () => { const back = addView(readViews(readPreference(KEY)), view); if (back) keep(back); } },
    });
  };
  const image = async () => {
    setOpen(false);
    setAsking(false);
    try { await onImage(); } catch { toast.error(t('graph.imageFailed')); }
  };
  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); setAsking(false); }}>
      <PopoverTrigger asChild>
        <GraphButton compact={compact} label={t('graph.views')}><Bookmark aria-hidden="true" /></GraphButton>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={8} aria-label={t('graph.views')}
        className="flex max-h-[var(--radix-popover-content-available-height)] w-[min(20rem,calc(100vw-1rem))] flex-col gap-3 p-4">
        <h2 className="font-medium text-sm">{t('graph.savedViews')}</h2>
        {views.length > 0 && <ul className="-mx-2 max-h-64 min-h-0 overflow-y-auto overscroll-contain">
          {views.map((view) => {
            const on = isShown(view, now);
            return (
              <li key={view.name} className="flex items-center gap-1 rounded-(--radius-inner) hover:bg-accent">
                <button type="button" aria-current={on || undefined} title={view.name} onClick={() => { setOpen(false); onShow(view); }}
                  className={cn('flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-(--radius-inner) px-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset', on && 'font-medium')}>
                  <span className="min-w-0 flex-1 truncate">{view.name}</span>{on && <Check aria-hidden="true" className="size-4 shrink-0" />}
                </button>
                <Button type="button" size="icon" variant="ghost" className="size-8 shrink-0" aria-label={t('graph.removeView', { name: view.name })} title={t('graph.removeView', { name: view.name })} onClick={() => remove(view)}><X aria-hidden="true" /></Button>
              </li>
            );
          })}
        </ul>}
        <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); save(); }}>
          <Input value={name} maxLength={LONGEST_NAME} placeholder={t('graph.viewName')} aria-label={t('graph.viewName')} className="h-9 min-w-0 flex-1" autoComplete="off" onChange={(event) => setName(event.target.value)} />
          <Button type="submit" size="sm" className="h-9" disabled={!name.trim()}>{t('graph.saveView')}</Button>
        </form>
        <p className="text-muted-foreground text-xs">{t('graph.viewHint')}</p>
        <div className="border-t pt-3">
          {asking ? <div role="group" aria-label={t('graph.image')} className="space-y-3">
            <p className="text-sm">{t('graph.imageNote')}</p>
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="ghost" onClick={() => setAsking(false)}>{t('graph.imageCancel')}</Button>
              <Button type="button" size="sm" autoFocus onClick={() => void image()}>{t('graph.imageSave')}</Button>
            </div>
          </div> : <Button type="button" size="sm" variant="outline" className="w-full" onClick={() => setAsking(true)}><ImageDown aria-hidden="true" />{t('graph.image')}</Button>}
        </div>
      </PopoverContent>
    </Popover>
  );
}
