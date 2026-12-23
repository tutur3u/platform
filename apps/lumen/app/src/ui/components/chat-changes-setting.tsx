import { useQuery } from '@tanstack/react-query';
import { Pencil } from '@tuturuuu/icons/lucide';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { chatChangesSettingsQuery, useSaveChatChanges } from '../chat-changes-api';
import { useI18n } from '../i18n';
import { Setting } from './setting-parts';

/** Whether what a person states in a chat may change their records. */
export function ChatChangesSetting() {
  const { t, errorMessage } = useI18n();
  const settings = useQuery(chatChangesSettingsQuery);
  const save = useSaveChatChanges();
  return (
    <Setting icon={Pencil} label={t('chatChange.setting')} hint={t('chatChange.settingHint')}>
      <Switch aria-label={t('chatChange.setting')} checked={(save.isPending ? save.variables : settings.data?.on) ?? false} disabled={!settings.data || save.isPending}
        onCheckedChange={(on) => save.mutate(on, { onError: (error) => toast.error(errorMessage(error)) })} />
    </Setting>
  );
}
