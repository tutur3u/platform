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
  bringBack,
  removeMemory,
  type SavedNote,
  savedQuery,
  type Tell,
} from './calls';
import { type Draft, draftOf, memoryDraft } from './draft';

/** Undo ends this much before Lumen lets go. */
const EARLY_MS = 10_000;

/** The open form of the Memory page, and what its buttons do. */
export function useMemoryChanges(notices: Notices<string>) {
  const { say } = notices;
  const client = useQueryClient();
  const { language } = useI18n();
  const words = language === 'vi' ? vi : en;
  // What was typed is kept in `draft.ts`, and it comes back with the page.
  const [draft, setDraft] = useState<Draft | null>(memoryDraft.kept);
  const [isBusy, setIsBusy] = useState(false);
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
    void client.invalidateQueries({ queryKey: savedQuery.queryKey });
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
      notices.offer({ text: words.removed, undo: note.id, until });
      show();
    });
  const undo = (id: string) =>
    once(async () => {
      const isSame = notices.begin();
      const code = await bringBack(id);
      if (!isSame()) return;
      const isOver = code === 'not_found';
      if (code === null || isOver) notices.drop(id);
      if (code === null) show('undone');
      else failed(code, isOver ? 'undoOver' : undefined);
    });
  return { draft, isBusy, write, close, onSend, remove, undo };
}
