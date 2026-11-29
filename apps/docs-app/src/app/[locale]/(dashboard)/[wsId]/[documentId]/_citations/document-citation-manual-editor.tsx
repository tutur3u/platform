'use client';

import { Plus } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import type { CitationManualEditorProps } from '@tuturuuu/ui/text-editor/citation';
import { useTranslations } from 'next-intl';
import { type FormEvent, useId, useMemo, useState } from 'react';
import { ManualContributorRow } from './manual-contributor-row';
import { issueKey } from './manual-issue-key';
import { ManualTypeSelect } from './manual-type-select';
import { ManualDateFields } from './manual-date-fields';
import {
  defaultContributorRole,
  MANUAL_FIELDS_BY_TYPE,
  type ManualContributor,
  type ManualSourceType,
  type ManualTextField,
  type ManualWorkDraft,
  manualDraftFrom,
  manualDraftToWork,
  newContributor,
} from './manual-work-draft';
import {
  editableWork,
  manualDraftFromWork,
  mergeEditedWork,
} from './manual-work-edit';

const INPUT_TYPE: Partial<Record<ManualTextField, 'url' | 'date'>> = {
  url: 'url',
  accessed: 'date',
};

export function DocumentCitationManualEditor({
  draft: seed,
  work: savedWork,
  submitLabel,
  onSubmit,
  onCancel,
}: CitationManualEditorProps) {
  const t = useTranslations('documents.citations.manual');
  const prefix = useId();
  // Editing keeps the saved work as the base so unshown fields survive.
  const [base] = useState(() =>
    savedWork === undefined ? null : editableWork(savedWork)
  );
  const [draft, setDraft] = useState<ManualWorkDraft>(
    () => (base && manualDraftFromWork(base)) ?? manualDraftFrom(seed)
  );
  const [workId] = useState(() => `manual:${crypto.randomUUID()}`);
  const result = useMemo(
    () =>
      base ? mergeEditedWork(base, draft) : manualDraftToWork(draft, workId),
    [base, draft, workId]
  );
  const invalid = new Set(result.kind === 'invalid' ? result.fields : []);

  const set = <K extends keyof ManualWorkDraft>(
    key: K,
    value: ManualWorkDraft[K]
  ) => setDraft((current) => ({ ...current, [key]: value }));
  const setContributor = (key: string, patch: Partial<ManualContributor>) =>
    set(
      'contributors',
      draft.contributors.map((entry) =>
        entry.key === key ? { ...entry, ...patch } : entry
      )
    );

  // An untouched form follows the type's usual credit (editors for edited books).
  const setType = (type: ManualSourceType) =>
    setDraft((current) => ({
      ...current,
      type,
      contributors: current.contributors.map((entry) =>
        !entry.family && !entry.given && !entry.name
          ? { ...entry, role: defaultContributorRole(type) }
          : entry
      ),
    }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (result.kind === 'ready') onSubmit(result.work);
  };

  const field = (name: ManualTextField) => {
    const id = `${prefix}-${name}`;
    return (
      <div key={name} className="flex flex-col gap-1.5">
        <Label htmlFor={id}>{t(`fields.${name}`)}</Label>
        <Input
          id={id}
          type={INPUT_TYPE[name] ?? 'text'}
          value={draft[name]}
          maxLength={name === 'url' ? 4000 : 2000}
          aria-invalid={invalid.has(name) || undefined}
          onChange={(event) => set(name, event.target.value)}
        />
      </div>
    );
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
      <ManualTypeSelect
        id={`${prefix}-type`}
        value={draft.type}
        onChange={setType}
      />

      {field('title')}

      <fieldset
        className="flex flex-col gap-2"
        aria-invalid={invalid.has('contributors') || undefined}
      >
        <legend className="mb-1.5 font-medium text-sm">
          {t('contributors')}
        </legend>
        {draft.contributors.map((contributor, index) => (
          <ManualContributorRow
            key={contributor.key}
            contributor={contributor}
            index={index}
            onChange={(patch) => setContributor(contributor.key, patch)}
            onRemove={() =>
              set(
                'contributors',
                draft.contributors.filter(
                  (entry) => entry.key !== contributor.key
                )
              )
            }
          />
        ))}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="self-start"
          onClick={() =>
            set('contributors', [
              ...draft.contributors,
              newContributor('person', {
                role: defaultContributorRole(draft.type),
              }),
            ])
          }
        >
          <Plus className="size-4" aria-hidden="true" />
          {t('add_contributor')}
        </Button>
      </fieldset>

      <ManualDateFields
        id={`${prefix}-nd`}
        draft={draft}
        invalid={invalid.has('date')}
        onPart={(part, value) => set(part, value)}
        onNoDate={(noDate) => set('noDate', noDate)}
      />

      {MANUAL_FIELDS_BY_TYPE[draft.type].map(field)}

      {result.kind === 'invalid' && (
        <p role="alert" className="text-destructive text-sm">
          {t('invalid', {
            fields: [...new Set(result.fields.map(issueKey))]
              .map((key) => t(`issue.${key}`))
              .join(', '),
          })}
        </p>
      )}

      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button type="submit" disabled={result.kind !== 'ready'}>
          {submitLabel ?? t('cite')}
        </Button>
      </div>
    </form>
  );
}
