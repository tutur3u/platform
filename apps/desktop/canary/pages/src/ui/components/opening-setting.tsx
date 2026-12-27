import { useQuery } from '@tanstack/react-query';
import { MessageSquareText } from '@tuturuuu/icons/lucide';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useI18n } from '../i18n';
import { settingsQuery, useSaveSettings } from '../settings-api';
import { Setting } from './setting-parts';

/** In Settings > Chat. The server reads it too, so with it off there is no such request whatever a page asks for. */
export function OpeningSetting() {
  const { t, errorMessage } = useI18n();
  const settings = useQuery(settingsQuery).data;
  const save = useSaveSettings();
  return (
    <Setting icon={MessageSquareText} label={t('conversation.quickFirst')} hint={t('conversation.quickFirstHint')}>
      <Switch aria-label={t('conversation.quickFirst')} checked={settings?.values['chat.opening'] === true} disabled={!settings || save.isPending}
        onCheckedChange={(on) => void save.mutateAsync({ 'chat.opening': on }).catch((error) => toast.error(errorMessage(error)))} />
    </Setting>
  );
}
