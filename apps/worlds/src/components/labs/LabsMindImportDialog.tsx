import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { type FormEvent, type RefObject, useId, useState } from 'react';
import { WorldsDialogContent } from '../shell/WorldsDialogContent.tsx';
import type { LabsCopy } from './surface-copy.ts';

export type LabsImportableBoard = { id: string; title: string };

type ImportState = 'idle' | 'importing' | 'failed';

export function LabsMindImportForm({
  copy,
  boards,
  initialBoardId,
  onImport,
  onCancel,
}: {
  copy: LabsCopy;
  boards: readonly LabsImportableBoard[];
  initialBoardId?: string | null;
  /** Resolves once the scenario exists; rejects to show a retryable error. */
  onImport: (boardId: string) => Promise<void>;
  onCancel: () => void;
}) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(
    boards.some((board) => board.id === initialBoardId) ? initialBoardId : null
  );
  const [state, setState] = useState<ImportState>('idle');
  const importing = state === 'importing';
  const needle = query.trim().toLocaleLowerCase();
  const visible = needle
    ? boards.filter((board) => board.title.toLocaleLowerCase().includes(needle))
    : boards;
  // A board hidden by the search cannot be imported unseen.
  const canImport = visible.some((board) => board.id === selected);
  const emptyMessage =
    boards.length === 0
      ? copy.importEmpty
      : visible.length === 0
        ? copy.importNoMatches
        : null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !canImport || importing) return;
    setState('importing');
    try {
      await onImport(selected);
      setState('idle');
    } catch {
      setState('failed');
    }
  }

  return (
    <form className="grid min-w-0 gap-4" onSubmit={submit}>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-search`} className="sr-only">
          {copy.importSearchLabel}
        </Label>
        <Input
          id={`${id}-search`}
          type="search"
          value={query}
          placeholder={copy.importSearchPlaceholder}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <p
        role="status"
        className={emptyMessage ? 'text-muted-foreground text-sm' : 'sr-only'}
      >
        {emptyMessage}
      </p>
      {!emptyMessage && (
        <fieldset
          disabled={importing}
          className="max-h-64 min-w-0 space-y-1 overflow-y-auto"
        >
          <legend className="sr-only">{copy.importTitle}</legend>
          {visible.map((board) => (
            <label
              key={board.id}
              className="flex cursor-pointer items-center gap-3 rounded-md border border-border px-3 py-2 text-sm has-checked:border-primary has-checked:bg-accent has-focus-visible:ring-2 has-focus-visible:ring-ring has-focus-visible:ring-inset"
            >
              <input
                type="radio"
                name="board"
                value={board.id}
                checked={selected === board.id}
                onChange={() => setSelected(board.id)}
                className="accent-primary"
              />
              <span className="min-w-0 break-words">{board.title}</span>
            </label>
          ))}
        </fieldset>
      )}
      {state === 'failed' && (
        <p role="alert" className="text-destructive text-sm">
          {copy.importFailed}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          {copy.cancel}
        </Button>
        <Button
          type="submit"
          disabled={!canImport || importing}
          aria-busy={importing || undefined}
        >
          {importing ? copy.importing : copy.importConfirm}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function LabsMindImportDialog({
  copy,
  open,
  onOpenChange,
  boards,
  initialBoardId,
  onImport,
  returnFocusRef,
}: {
  copy: LabsCopy;
  /** Receives focus on close when the dialog had no opener, as from a link. */
  returnFocusRef?: RefObject<HTMLElement | null>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  boards: readonly LabsImportableBoard[];
  initialBoardId?: string | null;
  onImport: (boardId: string) => Promise<void>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <WorldsDialogContent
        closeLabel={copy.close}
        returnFocusRef={returnFocusRef}
      >
        <DialogHeader className="px-8 sm:pl-0">
          <DialogTitle>{copy.importTitle}</DialogTitle>
          <DialogDescription>{copy.importDescription}</DialogDescription>
        </DialogHeader>
        <LabsMindImportForm
          copy={copy}
          boards={boards}
          initialBoardId={initialBoardId}
          onCancel={() => onOpenChange(false)}
          onImport={async (boardId) => {
            await onImport(boardId);
            onOpenChange(false);
          }}
        />
      </WorldsDialogContent>
    </Dialog>
  );
}
