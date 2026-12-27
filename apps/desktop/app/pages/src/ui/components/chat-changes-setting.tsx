import { useQuery } from '@tanstack/react-query';
import { Pencil, Zap } from '@tuturuuu/icons/lucide';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { chatChangesSettingsQuery, useSaveChatChanges } from '../chat-changes-api';
import { useI18n } from '../i18n';
import { Setting } from './setting-parts';

/** Whether what a person states in a chat may change their records, and whether a small change waits for a press. */
export function ChatChangesSetting() {
  const { t, errorMessage } = useI18n();
  const settings = useQuery(chatChangesSettingsQuery);
  const save = useSaveChatChanges();
  const shown = { ...settings.data, ...(save.isPending && save.variables) };
  const change = (next: typeof save.variables & object) => save.mutate(next, { onError: (error) => toast.error(errorMessage(error)) });
  return (
    <>
      <Setting icon={Pencil} label={t('chatChange.setting')} hint={t('chatChange.settingHint')}>
        <Switch aria-label={t('chatChange.setting')} checked={shown.on ?? false} disabled={!settings.data || save.isPending} onCheckedChange={(on) => change({ on })} />
      </Setting>
      <Setting icon={Zap} label={t('chatChange.atOnceSetting')} hint={t('chatChange.atOnceHint')}>
        <Switch aria-label={t('chatChange.atOnceSetting')} checked={Boolean(shown.on && shown.atOnce)} disabled={!shown.on || save.isPending} onCheckedChange={(atOnce) => change({ atOnce })} />
      </Setting>
    </>
  );
}
