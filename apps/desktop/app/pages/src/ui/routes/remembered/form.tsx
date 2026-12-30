import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useId, useState } from 'react';
import {
  en,
  type RememberedWord,
  vi,
  wordFor,
} from '../../app/texts/remembered';
import { DraftDialog } from '../../components/draft-dialog';
import { useI18n } from '../../i18n';
import { useIsHere } from '../../lib/use-is-here';
import { addMemory, saveMemory, type Tell } from './calls';
import { type Draft, isTouched, memoryDraft } from './draft';

/** As long as Lumen takes them. */
const LONGEST = { title: 80, body: 1_200 } as const;

/** A new memory, or another text for one. Nothing is lost on a failure. */
export function MemoryForm({
  first,
  onSend,
  onClose,
}: {
  /** What was kept, or an untouched one. */
  first: Draft;
  /** Called right before something is sent. */
  onSend: () => Tell;
  onClose: () => void;
}) {
  const { language, t } = useI18n();
  const words = language === 'vi' ? vi : en;
  const id = useId();
  const [draft, setDraft] = useState(first);
  const [isBusy, setIsBusy] = useState(false);
  const [problem, setProblem] = useState<RememberedWord | null>(null);
  const isHere = useIsHere();
  const put = (part: Partial<Pick<Draft, 'title' | 'body'>>) => {
    const next = { ...draft, ...part };
    memoryDraft.keep(next);
    setDraft(next);
  };
  const close = () => {
    memoryDraft.keep(null);
    onClose();
  };
  const save = async () => {
    const { of, title, body } = draft;
    const empty = !title.trim() ? 'title' : !body.trim() ? 'body' : null;
    if (empty) {
      setProblem(empty === 'title' ? 'needsTitle' : 'needsNote');
      document.getElementById(`${id}-${empty}`)?.focus();
      return;
    }
    if (of && !isTouched(draft)) return close();
    setIsBusy(true);
    setProblem(null);
    const tell = onSend();
    const code = await memoryDraft.send(draft, () =>
      of ? saveMemory(of, { title, body }) : addMemory({ title, body })
    );
    setIsBusy(false);
    // Nothing was sent, and what was typed is still there.
    if (code === 'cancelled') return;
    if (code === null) return tell.done(of ? 'saved' : 'added');
    // A lock took this form in between. Then the page says it.
    if (isHere.current) setProblem(wordFor(code));
    else tell.failed(code);
  };
  return (
    <DraftDialog
      title={t(draft.of ? 'studio.memoryEdit' : 'studio.memoryNew')}
      description={draft.of ? words.editHint : t('studio.memoryHint')}
      text={words}
      isBusy={isBusy}
      problem={problem && words[problem]}
      isUnsaved={memoryDraft.isUnsaved}
      onSave={() => void save()}
      onClose={close}
    >
      <div className="space-y-2">
        <Label htmlFor={`${id}-title`}>{words.titleLabel}</Label>
        <Input
          id={`${id}-title`}
          value={draft.title}
          required
          autoComplete="off"
          maxLength={LONGEST.title}
          placeholder={words.titleHint}
          onChange={(event) => put({ title: event.target.value })}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-body`}>{t('studio.memoryBody')}</Label>
        <Textarea
          id={`${id}-body`}
          value={draft.body}
          required
          maxLength={LONGEST.body}
          placeholder={words.noteHint}
          className="min-h-32"
          onChange={(event) => put({ body: event.target.value })}
        />
      </div>
    </DraftDialog>
  );
}
