'use client';

import { Plus, X } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { parseAccountIds } from '../_lib/event-room-form-schema';

/**
 * Account UUIDs for hosts, co-hosts and the allowlist. Pasting a list
 * separated by commas, spaces or new lines adds every valid ID and keeps the
 * rest in the field for correction.
 */
export function AccountIdListEditor({
  id,
  value,
  max,
  onChange,
}: {
  id: string;
  value: string[];
  max: number;
  onChange: (ids: string[]) => void;
}) {
  const t = useTranslations('meet-event-rooms');
  const [draft, setDraft] = useState('');
  const [invalid, setInvalid] = useState(false);
  const full = value.length >= max;

  const add = () => {
    const { ids, rejected } = parseAccountIds(draft);
    if (ids.length === 0 && rejected.length === 0) return;
    onChange([...new Set([...value, ...ids])]);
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
          spellCheck={false}
          disabled={full}
          className="font-mono"
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? `${id}-invalid` : undefined}
          placeholder={t('account_ids_placeholder')}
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
        <Button type="button" variant="outline" disabled={full} onClick={add}>
          <Plus className="h-4 w-4" />
          {t('account_ids_add')}
        </Button>
      </div>
      {invalid && (
        <p id={`${id}-invalid`} className="text-destructive text-sm">
          {t('errors.account_id')}
        </p>
      )}
      {value.length > 0 && (
        <ul className="flex max-h-40 flex-wrap gap-2 overflow-y-auto">
          {value.map((accountId) => (
            <li
              key={accountId}
              className="flex items-center gap-1 rounded-md border bg-background py-0.5 pr-0.5 pl-2 font-mono text-xs"
            >
              <span className="break-all">{accountId}</span>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-6 w-6"
                aria-label={t('remove_entry', { entry: accountId })}
                onClick={() =>
                  onChange(value.filter((item) => item !== accountId))
                }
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
