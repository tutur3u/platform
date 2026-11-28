import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { type FormEvent, useId, useState } from 'react';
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

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || importing) return;
    setState('importing');
    try {
      await onImport(selected);
      setState('idle');
    } catch {
      setState('failed');
    }
  }

  return (
    <form className="grid gap-4" onSubmit={submit}>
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
      {boards.length === 0 || visible.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {boards.length === 0 ? copy.importEmpty : copy.importNoMatches}
        </p>
      ) : (
        <fieldset
          disabled={importing}
          className="max-h-64 space-y-1 overflow-y-auto"
        >
          <legend className="sr-only">{copy.importTitle}</legend>
          {visible.map((board) => (
            <label
              key={board.id}
              className="flex cursor-pointer items-center gap-3 rounded-md border border-border px-3 py-2 text-sm has-checked:border-primary has-checked:bg-accent"
            >
              <input
                type="radio"
                name="board"
                value={board.id}
                checked={selected === board.id}
                onChange={() => setSelected(board.id)}
                className="accent-primary"
              />
              <span className="truncate">{board.title}</span>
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
          disabled={!selected || importing}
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
}: {
  copy: LabsCopy;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  boards: readonly LabsImportableBoard[];
  initialBoardId?: string | null;
  onImport: (boardId: string) => Promise<void>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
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
      </DialogContent>
    </Dialog>
  );
}
