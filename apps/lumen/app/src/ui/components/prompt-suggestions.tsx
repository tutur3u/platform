import { Sparkles } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useI18n } from '../i18n';
import type { Collection, StoredRecord } from '../types';

export function useGenerateSuggestions(collection: Collection, records: StoredRecord[], count: number) {
  const { t, fieldLabel, collectionName, language } = useI18n();
  const fmt = new Intl.ListFormat(language, { type: 'conjunction' });
  const titleKey = collection.fields[0]?.key ?? '';
  const titles = records.slice(0, 3).flatMap((record) => {
    const title = record.data[titleKey];
    return typeof title === 'string' && title.trim() ? [title.trim().slice(0, 55)] : [];
  });
  const values = { n: count, name: collectionName(collection), fields: fmt.format(collection.fields.slice(0, 8).map((field) => fieldLabel(collection, field))) };
  return [
    { label: t('suggest.realistic'), text: titles.length ? t('suggest.generateWithExamples', { ...values, examples: fmt.format(titles) }) : t('suggest.generate', values) },
    { label: t('suggest.variedLabel'), text: t('suggest.varied', values) },
    { label: t('suggest.detailsLabel'), text: t('suggest.details', values) },
    { label: t('suggest.simpleLabel'), text: t('suggest.simple', values) },
  ];
}

export function PromptSuggestions({ items, onChoose }: { items: { label: string; text: string }[]; onChoose: (text: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map(({ label, text }) => (
        <Button type="button" size="sm" variant="secondary" key={label} title={text} onClick={() => onChoose(text)}>
          <Sparkles className="size-3" aria-hidden="true" />{label}
        </Button>
      ))}
    </div>
  );
}
