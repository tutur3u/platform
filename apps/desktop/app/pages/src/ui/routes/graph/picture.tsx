import { ImageDown } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { toast } from '@tuturuuu/ui/sonner';
import { type RefObject, useRef, useState } from 'react';
import type { GraphWord } from '../../app/texts/graph';
import { GraphButton } from '../../components/graph-row';
import { useI18n } from '../../i18n';
import { asDay } from '../../lib/graph-filter';
import { graphImage } from '../../lib/graph-image';
import { type Saved, saveFile } from '../../this-mac';
import { useWords } from './words';

/** What to say after the window that asks for a place. Nothing, if the person closed it. */
export const sayFor = (
  saved: Saved
): { word: GraphWord; isGood?: true } | undefined => {
  if (saved === 'cancelled') return undefined;
  if (saved === 'saved') return { word: 'imageSaved', isGood: true };
  if (saved === 'unknown') return { word: 'imageUnknown' };
  if (saved === 'wrong_ending') return { word: 'imageEnding' };
  if (saved === 'disk_full') return { word: 'imageDiskFull' };
  return { word: 'imageNotSaved' };
};

/**
 * The map as a picture. It is made before the question, because the app only
 * offers a file just after a click. It names records, so the question says that.
 */
export function Picture({ page }: { page: RefObject<HTMLElement | null> }) {
  const { t } = useI18n();
  const word = useWords();
  const [open, setOpen] = useState(false);
  const [bytes, setBytes] = useState<Uint8Array>();
  /** Counts the pictures, so a late one never answers for a newer question. */
  const last = useRef(0);
  const show = async (next: boolean) => {
    last.current += 1;
    const mine = last.current;
    setOpen(next);
    setBytes(undefined);
    if (!next) return;
    try {
      const canvas = page.current?.querySelector<HTMLCanvasElement>(
        '[data-graph-canvas] [role=application] canvas'
      );
      if (!canvas) throw new Error('No map');
      const image = await graphImage(canvas);
      const made = new Uint8Array(await image.arrayBuffer());
      if (last.current === mine) setBytes(made);
    } catch {
      if (last.current !== mine) return;
      setOpen(false);
      toast.error(t('graph.imageFailed'));
    }
  };
  const save = async () => {
    if (!bytes) return;
    const name = `${t('graph.title')} ${asDay(new Date())}`;
    const answer = saveFile(name, 'png', bytes);
    void show(false);
    const said = sayFor(await answer);
    if (said) (said.isGood ? toast.success : toast.error)(word(said.word));
  };
  return (
    <Popover open={open} onOpenChange={(next) => void show(next)}>
      <PopoverTrigger asChild>
        <GraphButton label={t('graph.image')}>
          <ImageDown aria-hidden="true" />
        </GraphButton>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={8}
        aria-label={t('graph.image')}
        className="w-[min(20rem,calc(100vw-1rem))] space-y-3 p-4"
      >
        <p className="text-sm">{t('graph.imageNote')}</p>
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => void show(false)}
          >
            {t('graph.imageCancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!bytes}
            onClick={() => void save()}
          >
            {t('graph.imageSave')}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
