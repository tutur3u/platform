import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { type FormEvent, useId, useState } from 'react';
import { useI18n } from '../../i18n';

/** A name for one thing in a list: typed, saved or given up in its own row. */
export function NameForm({
  label,
  example,
  first,
  most,
  save,
  isBusy,
  onSave,
  onCancel,
}: {
  label: string;
  /** Stands in the empty field. */
  example?: string;
  first: string;
  /** How long it may be. */
  most: number;
  save: string;
  isBusy: boolean;
  onSave: (name: string) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [name, setName] = useState(first);
  const text = name.trim();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (text && !isBusy) onSave(text);
  };
  return (
    <form onSubmit={submit} className="space-y-2 pt-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={id}
          value={name}
          maxLength={most}
          placeholder={example}
          autoComplete="off"
          autoFocus
          disabled={isBusy}
          className="max-w-56"
          onChange={(event) => setName(event.target.value)}
        />
        <Button type="submit" size="sm" disabled={isBusy || !text}>
          {save}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={isBusy}
          onClick={onCancel}
        >
          {t('aiModels.cancel')}
        </Button>
      </div>
    </form>
  );
}
