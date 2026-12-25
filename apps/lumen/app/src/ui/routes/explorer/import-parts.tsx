import { cn } from '@tuturuuu/utils/format';
import type { ReactNode } from 'react';
import type { ImportState } from '../../../mind/import-states';
import { ApiError } from '../../api';
import { useI18n } from '../../i18n';
import type { MessageKey } from '../../i18n/en';
import { counted } from '../../lib/counted';

/** The same colours as the states of files elsewhere in Explorer. What waits is the empty part of a bar. */
export const TONES = { done: 'var(--chart-1)', skipped: 'var(--muted-foreground)', failed: 'var(--destructive)', waiting: 'var(--border)' } as const;
type Parts = Partial<Record<'done' | 'skipped' | 'failed' | 'waiting', number>>;

export const Card = ({ title, hint, children, className }: { title: string; hint?: string; children: ReactNode; className?: string }) => (
  <section aria-label={title} className={cn('min-w-0 rounded-lg border bg-card p-4 sm:p-5', className)}>
    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3">
      <h3 className="font-semibold text-base">{title}</h3>
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
    </div>
    {children}
  </section>
);

/** Files by what became of them, in one line with a gap between the parts. */
export function ReadBar({ parts, thick = false }: { parts: Parts; thick?: boolean }) {
  const total = (parts.done ?? 0) + (parts.skipped ?? 0) + (parts.failed ?? 0) + (parts.waiting ?? 0);
  let x = 0;
  return (
    <svg aria-hidden="true" viewBox="0 0 1000 10" preserveAspectRatio="none" className={cn('block w-full overflow-hidden rounded-full bg-muted', thick ? 'h-3' : 'h-2')}>
      {(['done', 'skipped', 'failed'] as const).filter((state) => parts[state]).map((state, index, all) => {
        // A single file among thousands is still wide enough to see.
        const share = Math.max(4, parts[state]! / total * 1000 - 2);
        // The last part reaches the end once nothing waits.
        const width = index === all.length - 1 && !parts.waiting ? Math.max(4, 1000 - x) : share;
        const rect = <rect key={state} x={x} width={width} height={10} fill={TONES[state]} />;
        x += width + 2;
        return rect;
      })}
    </svg>
  );
}

const WHY = [
  'data_file_format', 'data_file_old', 'data_file_locked', 'data_media_needs_setup', 'data_size', 'data_file_unpacks', 'data_empty_text', 'data_no_words', 'data_media_late', 'data_media_unready', 'data_pictures_off', 'mind_deleted', 'data_file_invalid', 'data_file_heavy', 'data_file_stopped', 'mind_zip_locked', 'limit_reached',
  'mind_no_access', 'mind_missing', 'mind_secret', 'mind_code', 'data_code_key', 'mind_technical', 'mind_empty',
] as const;
/** Reading these again changes nothing until the file itself is another one, which Lumen notices by itself. */
export const FINAL: readonly string[] = ['data_file_format', 'data_file_old', 'data_file_locked', 'data_media_needs_setup', 'data_size', 'data_file_unpacks', 'data_empty_text', 'data_no_words', 'data_pictures_off', 'mind_deleted', 'mind_secret', 'mind_code', 'data_code_key'];

/** Numbers and reasons in words, for every part of the page. */
export function useImportWords() {
  const { t, language, errorMessage } = useI18n();
  const number = (value: number) => value.toLocaleString(language);
  const some = (key: Parameters<typeof counted>[0]) => (n: number) => t(counted(key, n), { n: number(n) });
  return {
    t, language, errorMessage, number,
    files: some('read.files'), folders: some('read.folders'), records: some('read.records'), links: some('read.links'),
    state: (state: ImportState) => t(`read.state.${state}`),
    why: (reason: string) => {
      const known = WHY.find((item) => item === reason);
      if (known) return t(`read.why.${known}` satisfies MessageKey);
      const said = errorMessage(new ApiError(reason));
      return said === errorMessage(null) ? t('read.why.other') : said;
    },
  };
}
