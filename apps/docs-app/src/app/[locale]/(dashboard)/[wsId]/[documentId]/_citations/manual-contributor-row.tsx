'use client';

import { Trash2 } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { useTranslations } from 'next-intl';
import {
  MANUAL_CONTRIBUTOR_ROLES,
  type ManualContributor,
  type ManualContributorRole,
} from './manual-work-draft';

/** One credited person or organization in the manual citation form. */
export function ManualContributorRow({
  contributor,
  index,
  onChange,
  onRemove,
}: {
  contributor: ManualContributor;
  index: number;
  onChange: (patch: Partial<ManualContributor>) => void;
  onRemove: () => void;
}) {
  const t = useTranslations('documents.citations.manual');
  const position = { index: index + 1 };
  return (
    <div className="flex flex-wrap items-center gap-2 [&>input]:min-w-0 [&>input]:flex-1 [&>input]:basis-28">
      <Select
        value={contributor.role}
        onValueChange={(role) =>
          onChange({ role: role as ManualContributorRole })
        }
      >
        <SelectTrigger
          className="w-32 shrink-0"
          aria-label={t('contributor_role', position)}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {MANUAL_CONTRIBUTOR_ROLES.map((role) => (
            <SelectItem key={role} value={role}>
              {t(`roles.${role}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={contributor.kind}
        onValueChange={(kind) =>
          onChange({ kind: kind as ManualContributor['kind'] })
        }
      >
        <SelectTrigger
          className="w-32 shrink-0"
          aria-label={t('contributor_kind', position)}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="person">{t('person')}</SelectItem>
          <SelectItem value="organization">{t('organization')}</SelectItem>
        </SelectContent>
      </Select>
      {contributor.kind === 'person' ? (
        <>
          <Input
            aria-label={t('family', position)}
            placeholder={t('family_placeholder')}
            value={contributor.family}
            onChange={(event) => onChange({ family: event.target.value })}
          />
          <Input
            aria-label={t('given', position)}
            placeholder={t('given_placeholder')}
            value={contributor.given}
            onChange={(event) => onChange({ given: event.target.value })}
          />
        </>
      ) : (
        <Input
          aria-label={t('organization_name', position)}
          value={contributor.name}
          onChange={(event) => onChange({ name: event.target.value })}
        />
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="shrink-0"
        aria-label={t('remove_contributor', position)}
        onClick={onRemove}
      >
        <Trash2 className="size-4" aria-hidden="true" />
      </Button>
    </div>
  );
}
