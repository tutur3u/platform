'use client';

import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useTranslations } from 'next-intl';
import { type ComponentProps, useId } from 'react';
import type { BankMetadata } from './schema';

export function BankField({
  label,
  multiline,
  placeholder,
  ...props
}: {
  label: string;
  multiline?: boolean;
  placeholder: string;
} & Pick<
  ComponentProps<typeof Input>,
  'value' | 'maxLength' | 'required' | 'disabled'
> & {
    onChange: (
      event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
    ) => void;
  }) {
  const id = useId();
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id}>{label}</Label>
      {multiline ? (
        <Textarea id={id} placeholder={placeholder} {...props} />
      ) : (
        <Input id={id} placeholder={placeholder} {...props} />
      )}
    </div>
  );
}

const metadataFields = {
  subject: 60,
  grade: 40,
  topic: 100,
  tags: 418,
} as const;
type MetadataDraft = Omit<BankMetadata, 'tags'> & { tags: string };

export function metadataDraft(metadata?: BankMetadata): MetadataDraft {
  return {
    subject: metadata?.subject ?? '',
    grade: metadata?.grade ?? '',
    topic: metadata?.topic ?? '',
    tags: metadata?.tags.join(', ') ?? '',
  };
}

export function metadataInput(draft: MetadataDraft) {
  return {
    ...draft,
    tags: [
      ...new Set(
        draft.tags
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean)
      ),
    ],
  };
}

export function MetadataFields({
  draft,
  onChange,
}: {
  draft: MetadataDraft;
  onChange: (value: MetadataDraft) => void;
}) {
  const t = useTranslations('meet.call.questionBank');
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {(Object.keys(metadataFields) as Array<keyof MetadataDraft>).map(
        (field) => (
          <BankField
            key={field}
            label={t(field)}
            placeholder={t(`${field}Placeholder`)}
            value={draft[field]}
            maxLength={metadataFields[field]}
            onChange={(event) =>
              onChange({ ...draft, [field]: event.target.value })
            }
          />
        )
      )}
    </div>
  );
}
