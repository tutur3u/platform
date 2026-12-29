import { onClear, onSave } from '../this-mac';

/**
 * What somebody typed and has not saved yet, kept beside its page, so that a
 * lock doesn't take it. Nothing of it is drawn while the app is locked. Another
 * account never sees it, and the app asks before it closes or opens another
 * project with it.
 */
export function createKeptDraft<Draft>(isTouched: (draft: Draft) => boolean) {
  let kept: Draft | null = null;
  let listens = false;
  const isUnsaved = () => kept !== null && isTouched(kept);
  const isStill = (draft: Draft) =>
    JSON.stringify(kept) === JSON.stringify(draft);
  return {
    isUnsaved,
    /**
     * Saves this draft, and drops it once that worked. What was typed since, or
     * after a lock, is another draft and stays.
     */
    async send(
      draft: Draft,
      save: () => Promise<string | null>
    ): Promise<string | null> {
      const code = await save();
      if (code === null && isStill(draft)) kept = null;
      return code;
    },
    kept: (): Draft | null => kept,
    keep(draft: Draft | null): void {
      kept = draft;
      if (listens || !draft) return;
      listens = true;
      onClear((reason) => {
        if (reason === 'account') kept = null;
      });
      onSave(async () => !isUnsaved());
    },
  };
}
