import { Button } from '@tuturuuu/ui/button';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useId, useState } from 'react';

export interface ReviewFixLabels {
  label: string;
  placeholder: string;
  save: string;
  cancel: string;
}

/**
 * Inline correction for a claim. Ctrl or Cmd + Enter saves, Escape cancels;
 * card shortcuts stay quiet while the field has focus.
 */
export function ReviewFixForm({
  initialValue,
  labels,
  pending,
  onSave,
  onCancel,
}: {
  initialValue: string;
  labels: ReviewFixLabels;
  pending: boolean;
  onSave: (value: string) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [value, setValue] = useState(initialValue);
  const trimmed = value.trim();
  const canSave =
    !pending && trimmed.length > 0 && trimmed !== initialValue.trim();

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave) onSave(trimmed);
      }}
    >
      <label htmlFor={id} className="font-medium text-sm">
        {labels.label}
      </label>
      <Textarea
        id={id}
        autoFocus
        value={value}
        placeholder={labels.placeholder}
        maxLength={2000}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            onCancel();
          } else if (
            event.key === 'Enter' &&
            (event.metaKey || event.ctrlKey)
          ) {
            event.preventDefault();
            if (canSave) onSave(trimmed);
          }
        }}
      />
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          {labels.cancel}
        </Button>
        <Button type="submit" disabled={!canSave}>
          {labels.save}
        </Button>
      </div>
    </form>
  );
}
