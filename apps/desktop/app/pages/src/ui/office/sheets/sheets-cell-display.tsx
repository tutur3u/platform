import { useI18n } from '../../i18n';
import type { SheetsCellDisplay } from './workbook-types';

/** What there is to know about a cell besides what it shows, in words. */
export function useCellWords(): (value: SheetsCellDisplay) => string {
  const { t } = useI18n();
  return (value) => {
    if (value.kind === 'error')
      return value.text === '#CIRC!' ? t('sheets.circular') : '';
    const { note } = value;
    if (!note) return '';
    if (note.is === 'point')
      return t('sheets.point', { value: note.value, whole: note.whole });
    if (note.is !== 'result') return t(`sheets.${note.is}`);
    const { notCounted, point } = note;
    return [
      notCounted && t('sheets.result.notCounted', { count: notCounted }),
      point && t('sheets.result.point', { count: point }),
    ]
      .filter(Boolean)
      .join(' ');
  };
}

export function SheetsCellValue({ value }: { value: SheetsCellDisplay }) {
  const words = useCellWords()(value);
  if (value.kind === 'value' && !words) return value.text;
  return (
    <span
      className={
        value.kind === 'error'
          ? 'text-destructive'
          : 'underline decoration-dotted underline-offset-2'
      }
      title={words || undefined}
    >
      {value.text}
    </span>
  );
}

/** The same words for the chosen cell, so they also come with the keyboard, a tap and a screen reader. */
export function SheetsCellNoteLine({ value }: { value: SheetsCellDisplay }) {
  const words = useCellWords()(value);
  return (
    <p
      role="status"
      className={
        words
          ? 'border-border border-t px-3 py-1.5 text-muted-foreground text-xs'
          : 'sr-only'
      }
    >
      {words}
    </p>
  );
}
