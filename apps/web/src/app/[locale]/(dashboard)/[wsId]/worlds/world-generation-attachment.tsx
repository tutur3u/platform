'use client';

import { Button } from '@tuturuuu/ui/button';
import { Label } from '@tuturuuu/ui/label';
import { useTranslations } from 'next-intl';
import { type ChangeEvent, useId, useState } from 'react';
import {
  type AttachmentError,
  attachmentAccept,
  attachmentLimitsKb,
  type GenerationAttachment,
  readAttachment,
} from './generation-request';

export function WorldGenerationAttachment({
  value,
  disabled,
  onChange,
}: {
  value: GenerationAttachment | null;
  disabled: boolean;
  onChange: (attachment: GenerationAttachment | null) => void;
}) {
  const t = useTranslations('worlds.generation');
  const id = useId();
  const [error, setError] = useState<
    AttachmentError | 'attachment_read' | null
  >(null);

  async function pick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    try {
      const result = await readAttachment(file);
      if (typeof result === 'string') {
        setError(result);
        return;
      }
      setError(null);
      onChange(result);
    } catch {
      setError('attachment_read');
    }
  }

  return (
    <div className="grid gap-2 rounded-lg border border-border border-dashed p-3">
      <Label htmlFor={`${id}-file`}>{t('attachment')}</Label>
      <p id={`${id}-hint`} className="text-muted-foreground text-xs">
        {t('attachment_hint', attachmentLimitsKb)}
      </p>
      {value ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="min-w-0 truncate">{value.name}</span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={disabled}
            onClick={() => onChange(null)}
          >
            {t('attachment_remove')}
          </Button>
        </div>
      ) : (
        <input
          id={`${id}-file`}
          type="file"
          accept={attachmentAccept}
          disabled={disabled}
          aria-describedby={error ? `${id}-error` : `${id}-hint`}
          onChange={pick}
          className="text-sm file:mr-3 file:rounded-md file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:text-secondary-foreground"
        />
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-destructive text-sm">
          {t(error, attachmentLimitsKb)}
        </p>
      )}
    </div>
  );
}
