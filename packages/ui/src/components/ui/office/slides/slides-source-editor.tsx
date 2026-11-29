'use client';

import { Label } from '@tuturuuu/ui/label';
import { Textarea } from '@tuturuuu/ui/textarea';
import { cn } from '@tuturuuu/utils/format';
import { useId } from 'react';
import type { SlidesSourceEditorLabels } from './types';

export interface SlidesSourceEditorProps {
  value: string;
  onValueChange: (value: string) => void;
  labels: SlidesSourceEditorLabels;
  readOnly?: boolean;
  disabled?: boolean;
  className?: string;
}

/** Controlled Markdown source for a whole deck. */
export function SlidesSourceEditor({
  value,
  onValueChange,
  labels,
  readOnly,
  disabled,
  className,
}: SlidesSourceEditorProps) {
  const id = useId();

  return (
    <div className={cn('flex min-h-0 flex-col gap-2', className)}>
      <Label htmlFor={id} className="font-medium text-sm">
        {labels.label}
      </Label>
      <Textarea
        id={id}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        placeholder={labels.placeholder}
        readOnly={readOnly}
        disabled={disabled}
        spellCheck
        className="min-h-64 flex-1 resize-none font-mono text-sm leading-relaxed"
      />
    </div>
  );
}
