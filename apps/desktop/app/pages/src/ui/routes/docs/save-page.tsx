import { FileDown } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useRef, useState } from 'react';
import { useTextWords } from '../../components/formatted-text';
import { useI18n } from '../../i18n';
import type { Draft } from '../../office/saver';
import { saveFile } from '../../this-mac';
import { ANSWERS, LOST, markdownFile, type ReadyFile } from './markdown-file';
import type { DocText } from './text';

/** Offers the open document as a Markdown file. */
export function SavePage({ draft }: { draft: Draft<DocText> }) {
  const { t } = useI18n();
  const [isOpen, setOpen] = useState(false);
  return (
    <>
      <Button
        size="icon"
        variant="ghost"
        className="size-8"
        aria-label={t('docs.save')}
        title={t('docs.save')}
        onClick={() => setOpen(true)}
      >
        <FileDown aria-hidden="true" className="size-4" />
      </Button>
      {isOpen && <SaveWindow draft={draft} onClose={() => setOpen(false)} />}
    </>
  );
}

type Made = { of: Draft<DocText>; file: ReadyFile | 'failed' };
type Try =
  | { is: 'waiting' }
  | { is: 'asking' }
  | { is: 'answered'; answer: keyof typeof ANSWERS };

function SaveWindow({
  draft,
  onClose,
}: {
  draft: Draft<DocText>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { kept } = useTextWords('');
  const [made, setMade] = useState<Made>();
  const [last, setLast] = useState<Try>({ is: 'waiting' });
  // Another text needs another file. Until that one is there, nothing can be saved.
  const file = made?.of === draft ? made.file : undefined;
  useEffect(() => {
    if (made?.of === draft) return;
    // After the window is drawn, because a long text takes a moment.
    const timer = setTimeout(() => {
      try {
        setMade({ of: draft, file: markdownFile(draft, kept) });
      } catch {
        setMade({ of: draft, file: 'failed' });
      }
    });
    return () => clearTimeout(timer);
  }, [draft, made, kept]);
  const isReady = file !== undefined && file !== 'failed';
  /** This window may be closed before the app answers. */
  const isHere = useRef(false);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);

  async function save() {
    if (!isReady || last.is === 'asking') return;
    // First of all, and with a file that is ready: the press counts only for a moment.
    const saving = saveFile(
      draft.title.trim().slice(0, 255) || t('office.untitled'),
      'md',
      file.bytes
    );
    setLast({ is: 'asking' });
    const answer = await saving;
    if (answer === 'saved') {
      toast.success(t('docs.save.saved'));
      if (isHere.current) onClose();
      return;
    }
    if (!isHere.current) {
      if (answer !== 'cancelled') toast.error(t(ANSWERS[answer]));
      return;
    }
    setLast({ is: 'answered', answer });
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('docs.save')}</DialogTitle>
          <DialogDescription>{t('docs.save.hint')}</DialogDescription>
        </DialogHeader>
        {isReady && file.lost.length > 0 && (
          <div role="note" className="space-y-2 text-sm">
            <p>{t('docs.save.lost')}</p>
            <ul className="list-disc space-y-1 pl-5">
              {file.lost.map((lost) => (
                <li key={lost}>{t(LOST[lost])}</li>
              ))}
            </ul>
          </div>
        )}
        <p role="status" className="text-sm empty:hidden">
          {file === undefined
            ? t('docs.save.preparing')
            : last.is === 'answered' && last.answer === 'cancelled'
              ? t(ANSWERS.cancelled)
              : ''}
        </p>
        {(file === 'failed' ||
          (last.is === 'answered' && last.answer !== 'cancelled')) && (
          <p role="alert" className="text-destructive text-sm">
            {t(
              last.is === 'answered' && file !== 'failed'
                ? ANSWERS[last.answer]
                : 'docs.save.notMade'
            )}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('app.cancel')}
          </Button>
          <Button
            disabled={!isReady || last.is === 'asking'}
            onClick={() => void save()}
          >
            {t('app.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
