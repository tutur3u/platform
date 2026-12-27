import { useNavigate } from '@tanstack/react-router';
import { CircleHelp, Copy, Link2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { KINDS } from '../../../review/types';
import { useI18n } from '../../i18n';
import { useSuggestions } from '../../suggest-api';
import { Setting } from '../setting-parts';
import { SettingsSection } from '../settings-section';

const MARKS = { connect: Link2, duplicate: Copy, verify: CircleHelp };

/** How many suggested links wait. They are reviewed in one place, the Links list of the Graph page. */
export function Tidy() {
  const { t, errorMessage } = useI18n();
  const navigate = useNavigate();
  const report = useSuggestions([]);
  const items = report.data?.items ?? [];
  const counts = KINDS.map((kind) => ({ kind, n: items.filter((item) => item.kind === kind).length })).filter(({ n }) => n > 0);
  return (
    <SettingsSection id="memory-tidy" title={t('dream.title')} description={t('dream.lead')}>
      {report.isError ? <p role="alert" className="p-4 text-destructive text-sm md:px-5">{errorMessage(report.error)}</p>
        : <Setting icon={Link2} label={report.data ? t('dream.waiting', { n: items.length }) : t('dream.links')}
          hint={counts.length > 0 && <span className="flex flex-wrap items-center gap-x-3 gap-y-1">{counts.map(({ kind, n }) => {
            const Mark = MARKS[kind];
            return <span key={kind} className="flex items-center gap-1 text-xs tabular-nums"><Mark aria-hidden="true" className="size-3.5" />{t(`dream.${kind}`, { n })}</span>;
          })}</span>}>
          <Button size="sm" variant="outline" onClick={() => void navigate({ to: '/graph', search: { view: 'links', review: counts[0]?.kind } })}>{t('dream.open')}</Button>
        </Setting>}
    </SettingsSection>
  );
}
