'use client';

import { Plus, X } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { parseAllowlistEntry } from '../_lib/event-room-form-schema';

/**
 * Emails or `@domain` entries. Pasting a list separated by commas, spaces or
 * new lines adds every valid entry and keeps the invalid ones in the field
 * for correction.
 */
export function AllowlistEditor({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string[];
  onChange: (entries: string[]) => void;
}) {
  const t = useTranslations('meet-event-rooms');
  const [draft, setDraft] = useState('');
  const [invalid, setInvalid] = useState(false);

  const add = () => {
    const tokens = draft.split(/[\s,;]+/).filter(Boolean);
    if (tokens.length === 0) return;
    const next = new Set(value);
    const rejected: string[] = [];
    for (const token of tokens) {
      const entry = parseAllowlistEntry(token);
      if (entry) next.add(entry);
      else rejected.push(token);
    }
    onChange([...next]);
    setDraft(rejected.join(' '));
    setInvalid(rejected.length > 0);
  };

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Input
          id={id}
          value={draft}
          autoComplete="off"
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? `${id}-invalid` : undefined}
          placeholder={t('allowlist_placeholder')}
          onChange={(event) => {
            setDraft(event.target.value);
            setInvalid(false);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              add();
            }
          }}
        />
        <Button type="button" variant="outline" onClick={add}>
          <Plus className="h-4 w-4" />
          {t('allowlist_add')}
        </Button>
      </div>
      {invalid && (
        <p id={`${id}-invalid`} className="text-destructive text-sm">
          {t('errors.allowlist_entry')}
        </p>
      )}
      {value.length > 0 && (
        <ul className="flex max-h-40 flex-wrap gap-2 overflow-y-auto">
          {value.map((entry) => (
            <li
              key={entry}
              className="flex items-center gap-1 rounded-md border bg-background py-0.5 pr-0.5 pl-2 text-sm"
            >
              <span className="break-all">{entry}</span>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-6 w-6"
                aria-label={t('remove_entry', { entry })}
                onClick={() => onChange(value.filter((item) => item !== entry))}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
