import { Button } from '@tuturuuu/ui/button';
import { Label } from '@tuturuuu/ui/label';
import {
  type ChangeEvent,
  type DragEvent,
  useId,
  useRef,
  useState,
} from 'react';
import { useRestoreFocus } from '../shell/use-restore-focus.ts';
import {
  type AttachmentKind,
  attachmentAccept,
  attachmentImageMaxSide,
  attachmentImageMegabytes,
  attachmentTextKilobytes,
  checkAttachment,
  checkPng,
  isUtf8,
} from './studio-state.ts';
import { fill, type StudioCopy } from './surface-copy.ts';

export type StudioAttachment = { file: File; kind: AttachmentKind };

type AttachmentError =
  | 'attachmentDimensions'
  | 'attachmentType'
  | 'attachmentSize'
  | 'attachmentEncoding';

const attachmentHintValues = {
  imageSize: attachmentImageMegabytes,
  maxSide: attachmentImageMaxSide,
  textSize: attachmentTextKilobytes,
};

/** Validates type, size, PNG dimensions and UTF-8 text in the browser before upload. */
export async function readAttachment(
  file: File
): Promise<StudioAttachment | AttachmentError> {
  const check = checkAttachment(file);
  if (check.status !== 'ok') {
    return check.status === 'type' ? 'attachmentType' : 'attachmentSize';
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (check.kind === 'image') {
    const png = checkPng(bytes);
    if (png === 'type') return 'attachmentType';
    if (png === 'dimensions') return 'attachmentDimensions';
    return { file, kind: check.kind };
  }
  if (!isUtf8(bytes)) {
    return 'attachmentEncoding';
  }
  return { file, kind: check.kind };
}

export function StudioAttachmentField({
  copy,
  value,
  disabled,
  onChange,
}: {
  copy: StudioCopy;
  value: StudioAttachment | null;
  disabled: boolean;
  onChange: (attachment: StudioAttachment | null) => void;
}) {
  const id = useId();
  const [error, setError] = useState<AttachmentError | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  // Choosing and removing swap the control that held focus.
  const keepFocus = useRestoreFocus(value ? 'attached' : 'empty', true, () =>
    value ? removeButton.current : input.current
  );

  async function accept(file: File) {
    const result = await readAttachment(file);
    if (typeof result === 'string') {
      setError(result);
      return;
    }
    setError(null);
    onChange(result);
  }

  function pick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    keepFocus();
    void accept(file);
  }

  function drop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    const file = event.dataTransfer.files[0];
    if (file && !disabled && !value) void accept(file);
  }

  return (
    <div
      className="grid gap-2 rounded-lg border border-border border-dashed p-3"
      onDragOver={(event) => event.preventDefault()}
      onDrop={drop}
    >
      <Label htmlFor={`${id}-file`}>{copy.attachmentLabel}</Label>
      <p id={`${id}-hint`} className="text-muted-foreground text-xs">
        {fill(copy.attachmentHint, attachmentHintValues)}
      </p>
      {value ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span id={`${id}-name`} className="min-w-0 break-all">
            {value.file.name}
          </span>
          <Button
            ref={removeButton}
            aria-describedby={`${id}-name`}
            type="button"
            size="sm"
            variant="ghost"
            disabled={disabled}
            onClick={() => {
              keepFocus();
              onChange(null);
            }}
          >
            {copy.attachmentRemove}
          </Button>
        </div>
      ) : (
        <input
          ref={input}
          id={`${id}-file`}
          type="file"
          accept={attachmentAccept}
          disabled={disabled}
          aria-describedby={error ? `${id}-hint ${id}-error` : `${id}-hint`}
          onChange={pick}
          className="w-full min-w-0 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:text-secondary-foreground"
        />
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-destructive text-sm">
          {fill(copy[error], attachmentHintValues)}
        </p>
      )}
    </div>
  );
}
