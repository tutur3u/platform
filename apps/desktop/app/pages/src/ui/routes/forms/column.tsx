import { useQuery } from '@tanstack/react-query';
import { ClipboardList, FilePlus2, Upload } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useRef } from 'react';
import type { ColumnProps } from '../../app/pages';
import { usePlace } from '../../app/place';
import { Loading } from '../../components/loading';
import {
  RailTip,
  rowActive,
  rowColumns,
  rowGrid,
  rowInteractive,
  SidebarAction,
  slotIcon,
} from '../../components/sidebar-parts';
import { useI18n } from '../../i18n';
import { formsQuery } from './calls';
import { fromFile, LONGEST, newDraft } from './draft';
import { useForms } from './use-forms';
import { plain } from './words';

/** All forms on this Mac, beside the one that is open. */
export function FormsColumn({ compact, onOpened }: ColumnProps) {
  const { t } = useI18n();
  const [, here] = usePlace();
  const list = useQuery(formsQuery);
  const { words, reason, go, make } = useForms();
  const file = useRef<HTMLInputElement>(null);
  async function bringIn(chosen?: File) {
    if (!chosen) return;
    const read =
      chosen.size > 4 * LONGEST
        ? null
        : fromFile(await chosen.text().catch(() => ''));
    if (!read) return void toast.error(t('forms.badFile'));
    if ((await make(read.draft)) && read.leftOut)
      toast(t('forms.leftOut'), { duration: 15_000 });
    onOpened();
  }
  return (
    <>
      <div className="space-y-0.5">
        <SidebarAction
          compact={compact}
          label={t('forms.new')}
          onClick={() => void make(newDraft(words)).then(onOpened)}
        >
          <FilePlus2 aria-hidden="true" className={slotIcon} />
        </SidebarAction>
        <SidebarAction
          compact={compact}
          label={t('forms.bringIn')}
          onClick={() => file.current?.click()}
        >
          <Upload aria-hidden="true" className={slotIcon} />
        </SidebarAction>
        <input
          ref={file}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(event) => {
            void bringIn(event.target.files?.[0]);
            event.target.value = '';
          }}
        />
      </div>
      {list.isError && !compact && (
        <div role="alert" className="space-y-2 px-2 text-sm">
          <p>{reason(list.error)}</p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void list.refetch()}
          >
            {t('app.retry')}
          </Button>
        </div>
      )}
      {list.isPending && <Loading className="p-2" />}
      {list.data && (
        <nav aria-label={t('forms.title')} className="space-y-0.5">
          {list.data.map((row) => {
            const name = plain(row.title) || t('forms.untitled');
            const isHere = row.id === here;
            return (
              <RailTip key={row.id} compact={compact} label={name}>
                <a
                  href={`#/forms/${row.id}`}
                  aria-current={isHere ? 'page' : undefined}
                  aria-label={compact ? name : undefined}
                  onClick={(event) => {
                    event.preventDefault();
                    if (!isHere) go(row.id);
                    onOpened();
                  }}
                  className={`${rowGrid} ${rowColumns(compact)} ${isHere ? rowActive : rowInteractive} outline-none focus-visible:ring-2 focus-visible:ring-ring`}
                >
                  <ClipboardList aria-hidden="true" className={slotIcon} />
                  {!compact && (
                    <span className="truncate" data-side="text">
                      {name}
                    </span>
                  )}
                </a>
              </RailTip>
            );
          })}
        </nav>
      )}
    </>
  );
}
