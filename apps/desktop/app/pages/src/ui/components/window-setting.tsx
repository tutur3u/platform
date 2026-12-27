import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AppWindow } from '@tuturuuu/icons/lucide';
import { toast } from '@tuturuuu/ui/sonner';
import { useI18n } from '../i18n';
import { Setting } from './setting-parts';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

const CHOICES = ['last', 'normal', 'maximized', 'fullscreen', 'minimized'] as const;
type Choice = (typeof CHOICES)[number];
type Bridge = { opening(value?: Choice): Promise<Choice> };

/** Present only in the desktop app. A browser decides itself how it opens a window. */
const windowBridge = () => typeof window === 'undefined' ? undefined : (window as Window & { lumenWindow?: Bridge }).lumenWindow;
const KEY = ['window-opening'];

export function WindowSetting() {
  const bridge = windowBridge();
  return bridge ? <OpeningChoice bridge={bridge} /> : null;
}

function OpeningChoice({ bridge }: { bridge: Bridge }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const { data } = useQuery({ queryKey: KEY, queryFn: () => bridge.opening() });
  return (
    <Setting icon={AppWindow} label={t('opening.label')}>
      <Select value={data ?? 'last'} disabled={!data} onValueChange={(next) => void bridge.opening(next as Choice).then(
        (saved) => client.setQueryData(KEY, saved),
        () => toast.error(t('opening.failed')),
      )}>
        <SelectTrigger className="w-56" aria-label={t('opening.label')}><SelectValue /></SelectTrigger>
        <SelectContent>{CHOICES.map((item) => <SelectItem key={item} value={item}>{t(`opening.${item}`)}</SelectItem>)}</SelectContent>
      </Select>
    </Setting>
  );
}
