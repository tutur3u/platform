'use client';
import { Plus } from '@tuturuuu/icons';
import type { CollaborationPresence } from '@tuturuuu/realtime';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import { classNames as cn } from './class-names';
import { MiraFileBadge } from './mira-code-presence';
import { type NewFileError, newFilePathError } from './workbench-layout';
import { PresenceStack } from './workbench-presence';

/** Compact file tab strip with inline file creation; no separate form or helper copy. */
export function WorkbenchFiles({
  files,
  active,
  onSelect,
  onAdd,
  collaborators = [],
  miraFile,
  miraMark,
  inline = false,
}: {
  files: readonly string[];
  active: string | undefined;
  onSelect: (path: string) => void;
  collaborators?: CollaborationPresence[];
  miraFile?: string;
  miraMark?: ReactNode;
  /** Sit inside a toolbar instead of drawing a row of its own. */
  inline?: boolean;
  /** Absent when the participant may not add files (viewer, Learn problem, offline). */
  onAdd?: (path: string) => void;
}) {
  const t = useTranslations('programmingPlayground');
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<NewFileError | null>(null);
  const cancel = () => {
    setDraft(null);
    setError(null);
  };
  const commit = () => {
    if (draft === null) return;
    if (!draft.trim()) return cancel();
    const problem = newFilePathError(draft, files);
    if (problem) return setError(problem);
    onAdd?.(draft.trim());
    cancel();
  };
  return (
    <div
      className={cn(
        'flex items-center gap-1 overflow-x-auto',
        inline ? 'h-full min-w-0 flex-1' : 'h-9 shrink-0 border-b px-1.5'
      )}
    >
      <div role="tablist" className="flex shrink-0 items-center gap-0.5">
        {files.map((path) => (
          <button
            key={path}
            type="button"
            role="tab"
            aria-selected={path === active}
            onClick={() => onSelect(path)}
            className={cn(
              'flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2 font-mono text-xs transition-colors motion-reduce:transition-none',
              path === active
                ? 'bg-muted text-foreground'
                : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
            )}
          >
            {path}
            {miraFile === path && (
              <MiraFileBadge
                label={t('miraFileOpen', { path })}
                mark={miraMark}
              />
            )}
            <FileCollaborators path={path} collaborators={collaborators} />
          </button>
        ))}
      </div>
      {onAdd &&
        (draft === null ? (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-7 shrink-0"
            aria-label={t('addFile')}
            onClick={() => setDraft('')}
          >
            <Plus className="size-3.5" />
          </Button>
        ) : (
          <Input
            ref={(node) => node?.focus()}
            aria-label={t('newFile')}
            aria-invalid={!!error}
            placeholder={t('newFile')}
            value={draft}
            className="h-7 w-44 shrink-0 font-mono text-xs"
            onChange={(event) => {
              setDraft(event.target.value);
              setError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                commit();
              } else if (event.key === 'Escape') cancel();
            }}
            onBlur={() => (draft.trim() ? commit() : cancel())}
          />
        ))}
      {error && (
        <span role="alert" className="shrink-0 text-destructive text-xs">
          {t(error === 'duplicate' ? 'fileExists' : 'invalidFile')}
        </span>
      )}
    </div>
  );
}

function FileCollaborators({
  path,
  collaborators,
}: {
  path: string;
  collaborators: CollaborationPresence[];
}) {
  return (
    <PresenceStack
      names={collaborators
        .filter((person) => person.file === path)
        .map((person) => person.displayName)}
    />
  );
}
