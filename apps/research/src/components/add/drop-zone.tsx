import { FolderOpen, Terminal, Upload } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { useRef, useState } from 'react';
import { useCopy } from '../../i18n';
import type { IngestFile } from '../../lib/ports/types';

/**
 * One big drop zone that takes any file type. Unknown types are kept and
 * flagged downstream, never refused here.
 */
export function DropZone({
  disabled,
  cliOpen,
  onFiles,
  onToggleCli,
}: {
  disabled: boolean;
  cliOpen: boolean;
  onFiles: (files: IngestFile[]) => void;
  onToggleCli: () => void;
}) {
  const { m } = useCopy();
  const copy = m.add.drop;
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  return (
    <section
      aria-label={copy.title}
      data-over={over || undefined}
      onDragEnter={(event) => {
        event.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          setOver(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        if (!disabled && event.dataTransfer.files.length > 0)
          onFiles(Array.from(event.dataTransfer.files));
      }}
      className={cn(
        'flex flex-col items-center gap-2.5 rounded-2xl border-2 border-dashed bg-muted/50 px-5 py-8 text-center transition-colors',
        over ? 'border-primary bg-primary/5' : 'border-border'
      )}
    >
      <span className="grid size-12 place-items-center rounded-2xl bg-info/10 text-info">
        <Upload aria-hidden className="size-5.5" />
      </span>
      <h2 className="m-0 font-bold text-lg leading-6">{copy.title}</h2>
      <p className="m-0 max-w-prose text-muted-foreground text-sm">
        {copy.description}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => input.current?.click()}
        >
          <FolderOpen aria-hidden />
          {copy.choose}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={cliOpen}
          onClick={onToggleCli}
        >
          <Terminal aria-hidden />
          {copy.cli}
        </Button>
      </div>
      <input
        ref={input}
        type="file"
        multiple
        tabIndex={-1}
        aria-label={copy.choose}
        placeholder={copy.choose}
        className="sr-only"
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = '';
          if (files.length > 0) onFiles(files);
        }}
      />
    </section>
  );
}
