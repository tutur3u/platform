import { useQuery } from '@tanstack/react-query';
import { ScanText } from '@tuturuuu/icons/lucide';
import { Switch } from '@tuturuuu/ui/switch';
import type { Source } from '../../../mind/types';
import { Setting } from '../../components/setting-parts';
import { useI18n } from '../../i18n';
import { sourcesQuery, useMindAction } from '../../mind-api';

/** Whether the words in the pictures and scans of this folder are read. Not there where nothing on this computer reads them. */
export function PictureSwitch({ source, preparing }: { source: Source; preparing: boolean }) {
  const { t } = useI18n();
  const action = useMindAction();
  /** What reads pictures on a Mac also reads the pages of a scan. Tesseract does not. */
  const scans = useQuery(sourcesQuery).data?.together;
  if (source.pictures === undefined) return null;
  return (
    <div className="rounded-lg border bg-card">
      <Setting icon={ScanText} label={t('seeing.read')} hint={preparing && source.pictures ? `${t('seeing.preparing')}. ${t('seeing.once')}` : `${scans ? `${t('seeing.scans')} ` : ''}${t('seeing.hint')}`}>
        <Switch aria-label={t('seeing.read')} checked={source.pictures} disabled={action.isPending}
          onCheckedChange={(pictures) => action.mutate({ path: `sources/${source.id}`, method: 'PATCH', body: { pictures } })} />
      </Setting>
    </div>
  );
}
