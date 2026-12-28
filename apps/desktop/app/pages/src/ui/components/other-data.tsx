import { queryOptions, useQuery } from '@tanstack/react-query';
import { HardDrive } from '@tuturuuu/icons/lucide';
import { useId } from 'react';
import type { OtherData as Found } from '../../data/other-data';
import { api } from '../api';
import { useI18n } from '../i18n';
import { DateText } from './date-text';

export const otherDataQuery = queryOptions({ queryKey: ['other-data'], queryFn: () => api<Found[]>('/api/other-data') });

/** An empty Lumen says so when the data of another one is on this computer, and where. */
export function OtherData() {
  const { t } = useI18n();
  const id = useId();
  const found = useQuery(otherDataQuery).data;
  if (!found?.length) return null;
  return (
    <section aria-labelledby={id} className="max-w-6xl space-y-3 rounded-xl border bg-card p-5">
      <h2 id={id} className="flex items-center gap-2 font-semibold text-lg"><HardDrive aria-hidden="true" className="size-5 shrink-0" />{t('other.title')}</h2>
      <p className="text-sm">{t('other.body')}</p>
      <ul className="space-y-2">
        {found.map(({ path, changedAt }) => (
          <li key={path} className="rounded-lg bg-muted px-3 py-2 text-sm">
            <p className="select-text font-medium wrap-anywhere">{path}</p>
            <p className="text-muted-foreground">{t('other.used')}: <DateText value={changedAt} /></p>
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground text-sm">{t('other.safe')}</p>
    </section>
  );
}
