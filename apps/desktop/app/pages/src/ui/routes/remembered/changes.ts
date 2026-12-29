import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import {
  en,
  type RememberedWord,
  vi,
  wordFor,
} from '../../app/texts/remembered';
import { useI18n } from '../../i18n';
import type { Notices } from '../../lib/use-notices';
import {
  answerLearned,
  bringBack,
  type Learned,
  type LearningMode,
  rememberedKeys,
  removeMemory,
  type Said,
  type SavedNote,
  setMode,
  type Tell,
  type Verb,
} from './calls';
import { type Draft, draftOf, memoryDraft } from './draft';
import { useOutcome } from './learned';

/** What the last change can be taken back with. */
export type Back =
  | { memory: string }
  | { learned: Pick<Learned, 'id' | 'turn'>; verb: Verb };

/** Undo ends this much before Lumen lets go. */
const EARLY_MS = 10_000;

/** The open form of the Memory page, and what its buttons do. */
export function useMemoryChanges(notices: Notices<Back>) {
  const { say } = notices;
  const client = useQueryClient();
  const { language } = useI18n();
  const words = language === 'vi' ? vi : en;
  // What was typed is kept in `draft.ts`, and it comes back with the page.
  const [draft, setDraft] = useState<Draft | null>(memoryDraft.kept);
  const [isBusy, setIsBusy] = useState(false);
  const outcome = useOutcome();
  const write = useCallback(
    (of: Draft['of']) => {
      say(undefined);
      setDraft(draftOf(of));
    },
    [say]
  );
  const close = () => setDraft(null);
  /** It leaves an open form alone: someone may write while another change runs. */
  const show = (is?: RememberedWord, isProblem?: true) => {
    say(is && { text: words[is], ...(isProblem && { isProblem }) });
    void client.invalidateQueries({ queryKey: rememberedKeys.all });
  };
  const failed = (code: string, is = wordFor(code)) => {
    if (code !== 'cancelled') show(is, true);
  };
  /** For the form. Only its own success closes it. */
  const onSend = (): Tell => {
    const isSame = notices.begin();
    return {
      done(is) {
        if (!isSame()) return;
        close();
        show(is);
      },
      failed: (code) => isSame() && failed(code),
    };
  };
  const once = async (work: () => Promise<void>) => {
    if (isBusy) return;
    setIsBusy(true);
    await work();
    setIsBusy(false);
  };
  const remove = (note: SavedNote) =>
    once(async () => {
      say(undefined);
      const isSame = notices.begin();
      const made = await removeMemory(note);
      // Another account is there by now.
      if (!isSame()) return;
      if (made.code === 'memory_changed')
        return failed(made.code, 'notRemoved');
      if (made.code !== null) return failed(made.code);
      const left = made.value.undoMs - EARLY_MS;
      if (left <= 0) return show('removed');
      const until = Date.now() + left;
      notices.offer({ text: words.removed, undo: { memory: note.id }, until });
      show();
    });
  const answer = async (
    { id, turn }: Pick<Learned, 'id' | 'turn'>,
    verb: Verb,
    said?: Said
  ) => {
    const isSame = notices.begin();
    const made = await answerLearned({ id, turn }, verb, said);
    if (!isSame()) return made.code;
    if (made.code !== null) {
      failed(made.code);
      return made.code;
    }
    const { status } = made.value;
    show();
    // Offered again: it stands in the list, and that says enough.
    if (status !== 'proposed')
      notices.offer({
        text: outcome(made.value),
        undo: {
          learned: { id, turn },
          verb: status === 'skipped' || status === 'undone' ? 'again' : 'undo',
        },
      });
    return null;
  };
  const reply = (item: Learned, verb: Verb, said?: Said) =>
    once(async () => {
      await answer(item, verb, said);
    });
  const undo = (last: Back) =>
    once(async () => {
      const isSame = notices.begin();
      if ('learned' in last) {
        const code = await answer(last.learned, last.verb);
        // Lumen has it in another state by now, so this Undo can never work.
        const isOver = code === 'answered' || code === 'not_found';
        if (isSame() && (code === null || isOver)) notices.drop(last);
        return;
      }
      const code = await bringBack(last.memory);
      if (!isSame()) return;
      const isOver = code === 'not_found';
      if (code === null || isOver) notices.drop(last);
      if (code === null) show('undone');
      else failed(code, isOver ? 'undoOver' : undefined);
    });
  const learn = (mode: LearningMode) =>
    once(async () => {
      const isSame = notices.begin();
      const code = await setMode(mode);
      if (!isSame()) return;
      if (code === null) show();
      else failed(code);
    });
  return {
    ...{ draft, isBusy, write, close, onSend },
    ...{ remove, undo, reply, learn },
  };
}
