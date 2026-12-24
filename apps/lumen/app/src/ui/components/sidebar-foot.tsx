import { Link } from '@tanstack/react-router';
import { Gauge, Settings } from '@tuturuuu/icons/lucide';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { useI18n } from '../i18n';
import { WorkCircle } from './work-circle';
import { RailTip, rowActive, rowColumns, rowGrid, rowInteractive, slotIcon } from './sidebar-parts';

/**
 * The last row of every sidebar: Settings, and at its right small buttons for Benchmarks and for what Lumen is doing. In the
 * rail they stand above Settings, which so keeps its place when the sidebar opens or closes.
 */
export function SidebarFoot({ compact, onSettings, onNavigate }: { compact: boolean; onSettings: () => void; onNavigate: () => void }) {
  const { t } = useI18n();
  const small = compact ? `${rowGrid} ${rowColumns(true)} ${rowInteractive}` : `flex size-8 shrink-0 items-center justify-center rounded-md ${rowInteractive}`;
  const work = <WorkCircle className={small} side={compact ? 'right' : 'top'} onOpen={onNavigate} />;
  const link = (
    <Link to="/benchmark" onClick={onNavigate} aria-label={t('bench.title')} activeProps={{ className: rowActive, 'aria-current': 'page' }}
      className={small}>
      <Gauge className={slotIcon} aria-hidden="true" />
    </Link>
  );
  return (
    <div className={compact ? 'flex flex-col gap-0.5' : 'flex items-center gap-0.5'}>
      {/* In the order they are seen, which the keyboard follows. */}
      {compact && work}
      {compact && <RailTip compact label={t('bench.title')}>{link}</RailTip>}
      <RailTip compact={compact} label={t('nav.settings')}>
        <button type="button" className={`${rowGrid} ${rowColumns(compact)} ${rowInteractive} min-w-0`} onClick={onSettings} aria-haspopup="dialog" aria-label={t('nav.settings')}>
          <Settings className={slotIcon} aria-hidden="true" />
          {!compact && <span className="truncate" data-side="text">{t('nav.settings')}</span>}
        </button>
      </RailTip>
      {!compact && (
        <span className="flex items-center gap-0.5" data-side="spot">
          <Tooltip>
            <TooltipTrigger asChild>{link}</TooltipTrigger>
            <TooltipContent side="top">{t('bench.title')}</TooltipContent>
          </Tooltip>
          {work}
        </span>
      )}
    </div>
  );
}
