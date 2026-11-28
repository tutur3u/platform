'use client';

import {
  BookOpen,
  ClipboardList,
  FileText,
  Scale,
  Siren,
} from '@tuturuuu/icons';
import { cn } from '@tuturuuu/utils/format';
import {
  type WikiTemplateId,
  wikiTemplateBody,
  wikiTemplateIds,
} from '@tuturuuu/wiki-core/source';
import { useTranslations } from 'next-intl';

const templateIcons: Record<WikiTemplateId, typeof FileText> = {
  blank: FileText,
  'how-to': BookOpen,
  runbook: Siren,
  'meeting-notes': ClipboardList,
  'decision-record': Scale,
};

type Translate = ReturnType<typeof useTranslations<'wiki.templates'>>;

/** Static keys so message extraction and type checks see every template. */
function templateCopy(
  t: Translate
): Record<WikiTemplateId, { title: string; description: string }> {
  return {
    blank: { title: t('blank.title'), description: t('blank.description') },
    'how-to': {
      title: t('how_to.title'),
      description: t('how_to.description'),
    },
    runbook: {
      title: t('runbook.title'),
      description: t('runbook.description'),
    },
    'meeting-notes': {
      title: t('meeting_notes.title'),
      description: t('meeting_notes.description'),
    },
    'decision-record': {
      title: t('decision_record.title'),
      description: t('decision_record.description'),
    },
  };
}

export function WikiTemplatePicker({
  value,
  onSelect,
  className,
}: {
  value: WikiTemplateId;
  /** Receives the template id and its Markdown starter body. */
  onSelect: (id: WikiTemplateId, body: string) => void;
  className?: string;
}) {
  const t = useTranslations('wiki.templates');
  const copy = templateCopy(t);
  return (
    <div
      aria-label={t('label')}
      className={cn('grid gap-2 sm:grid-cols-2 lg:grid-cols-5', className)}
      role="radiogroup"
    >
      {wikiTemplateIds.map((id) => {
        const Icon = templateIcons[id];
        const selected = value === id;
        return (
          <button
            aria-checked={selected}
            className={cn(
              'flex flex-col items-start gap-1 rounded-lg border bg-card p-3 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              selected && 'border-primary ring-1 ring-primary'
            )}
            key={id}
            onClick={() => onSelect(id, wikiTemplateBody(id))}
            role="radio"
            type="button"
          >
            <Icon aria-hidden className="size-4 text-muted-foreground" />
            <span className="font-medium text-sm">{copy[id].title}</span>
            <span className="text-muted-foreground text-xs">
              {copy[id].description}
            </span>
          </button>
        );
      })}
    </div>
  );
}
