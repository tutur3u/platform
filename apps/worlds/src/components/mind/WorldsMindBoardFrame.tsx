import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Textarea } from '@tuturuuu/ui/textarea';
import { type FormEvent, type ReactNode, useId, useRef, useState } from 'react';
import { useRestoreFocus } from '../shell/use-restore-focus.ts';
import { MindPatchCard, type MindPatchProposal } from './MindPatchCard.tsx';
import {
  labsHandoffHref,
  type MindCopy,
  mindLibraryHref,
  resolveMindCopy,
  type SurfaceLocale,
} from './surface-copy.ts';

export type { MindPatchProposal } from './MindPatchCard.tsx';

export type WorldsMindBoardFrameProps = {
  wsId: string;
  board: { id: string; title: string };
  locale?: SurfaceLocale;
  copy?: Partial<MindCopy>;
  /** The board canvas, rendered by the Mind board package. */
  children?: ReactNode;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  patches: readonly MindPatchProposal[];
  /** Resolves when a proposal is queued; rejects to show a retryable error. */
  onProposePatch: (prompt: string) => Promise<void>;
  onApplyPatch: (patchId: string) => void;
  onDiscardPatch: (patchId: string) => void;
  libraryHref?: string;
  labsHref?: string;
};

type ComposerState = 'idle' | 'sending' | 'failed';

export function WorldsMindBoardFrame({
  wsId,
  board,
  locale = 'en',
  copy: overrides,
  children,
  searchQuery,
  onSearchChange,
  patches,
  onProposePatch,
  onApplyPatch,
  onDiscardPatch,
  libraryHref = mindLibraryHref(wsId),
  labsHref = labsHandoffHref(wsId, board.id),
}: WorldsMindBoardFrameProps) {
  const copy = resolveMindCopy(locale, overrides);
  const id = useId();
  const [prompt, setPrompt] = useState('');
  const [composer, setComposer] = useState<ComposerState>('idle');
  const sending = composer === 'sending';
  const promptField = useRef<HTMLTextAreaElement>(null);
  const keepFocus = useRestoreFocus(
    composer,
    !sending,
    () => promptField.current
  );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = prompt.trim();
    if (!text || sending) return;
    if (event.currentTarget.contains(document.activeElement)) keepFocus();
    setComposer('sending');
    try {
      await onProposePatch(text);
      setPrompt('');
      setComposer('idle');
    } catch {
      setComposer('failed');
    }
  }

  return (
    <div className="grid flex-1 grid-rows-[auto_1fr] overflow-hidden rounded-lg border border-border bg-background text-foreground">
      <header className="flex flex-wrap items-center gap-3 border-border border-b px-4 py-3 md:px-6">
        <a
          href={libraryHref}
          className="text-muted-foreground text-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          {copy.backToLibrary}
        </a>
        <h1 className="min-w-0 flex-1 break-words font-semibold text-lg tracking-tight">
          {board.title}
        </h1>
        <div className="w-full sm:w-64">
          <Label htmlFor={`${id}-search`} className="sr-only">
            {copy.boardSearchLabel}
          </Label>
          <Input
            id={`${id}-search`}
            type="search"
            value={searchQuery}
            placeholder={copy.boardSearchPlaceholder}
            onChange={(event) => onSearchChange(event.target.value)}
          />
        </div>
        <Button asChild variant="outline">
          <a href={labsHref}>{copy.sendToLabs}</a>
        </Button>
      </header>
      <div className="grid min-h-0 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section aria-label={copy.canvasLabel} className="min-h-80 min-w-0">
          {children}
        </section>
        <aside
          aria-labelledby={`${id}-inspector`}
          className="flex min-h-0 min-w-0 flex-col gap-4 border-border border-t bg-card p-4 lg:border-t-0 lg:border-l"
        >
          <h2
            id={`${id}-inspector`}
            className="font-semibold text-base tracking-tight"
          >
            {copy.inspectorTitle}
          </h2>
          <form className="grid gap-2" onSubmit={submit}>
            <Label htmlFor={`${id}-prompt`}>{copy.promptLabel}</Label>
            <Textarea
              ref={promptField}
              id={`${id}-prompt`}
              rows={3}
              maxLength={4000}
              value={prompt}
              placeholder={copy.promptPlaceholder}
              disabled={sending}
              aria-describedby={
                composer === 'failed' ? `${id}-prompt-error` : undefined
              }
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.shiftKey) return;
                if (event.nativeEvent.isComposing) return;
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }}
              onChange={(event) => {
                setPrompt(event.target.value);
                if (composer === 'failed') setComposer('idle');
              }}
            />
            {composer === 'failed' && (
              <p
                id={`${id}-prompt-error`}
                role="alert"
                className="text-destructive text-sm"
              >
                {copy.promptFailed}
              </p>
            )}
            <Button
              type="submit"
              disabled={sending || !prompt.trim()}
              aria-busy={sending || undefined}
            >
              {sending ? copy.sendingPrompt : copy.sendPrompt}
            </Button>
          </form>
          {patches.length === 0 ? (
            <p className="text-muted-foreground text-sm">{copy.noPatches}</p>
          ) : (
            <ul className="min-h-0 space-y-3 overflow-y-auto">
              {patches.map((patch) => (
                <li key={patch.id}>
                  <MindPatchCard
                    copy={copy}
                    patch={patch}
                    onApply={onApplyPatch}
                    onDiscard={onDiscardPatch}
                  />
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
}
