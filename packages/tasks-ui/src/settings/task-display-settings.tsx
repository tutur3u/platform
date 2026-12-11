'use client';

import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import {
  useUpdateUserConfig,
  useUserBooleanConfig,
  useUserConfig,
} from '@tuturuuu/ui/hooks/use-user-config';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { Switch } from '@tuturuuu/ui/switch';
import { useTranslations } from 'next-intl';
import {
  DEFAULT_SHOW_TASK_IDENTIFIER,
  DEFAULT_TASK_DETAILS_EXPANDED,
  DEFAULT_TASK_EDITOR_TOOLBAR_MODE,
  readTaskEditorToolbarMode,
  TASK_DETAILS_DEFAULT_EXPANDED_CONFIG_ID,
  TASK_EDITOR_TOOLBAR_CONFIG_ID,
  TASKS_SHOW_TASK_IDENTIFIER_CONFIG_ID,
} from '../tu-do/shared/task-display-preferences';

function BooleanSetting({
  configId,
  defaultValue,
  description,
  title,
}: {
  configId: string;
  defaultValue: boolean;
  description: string;
  title: string;
}) {
  const { value, setValue, isLoading, isPending } = useUserBooleanConfig(
    configId,
    defaultValue
  );

  return (
    <SettingItemTab title={title} description={description}>
      <Switch
        aria-label={title}
        checked={value}
        onCheckedChange={setValue}
        disabled={isLoading || isPending}
      />
    </SettingItemTab>
  );
}

function EditorToolbarSetting() {
  const t = useTranslations('settings.tasks');
  const { data, isLoading } = useUserConfig(
    TASK_EDITOR_TOOLBAR_CONFIG_ID,
    DEFAULT_TASK_EDITOR_TOOLBAR_MODE
  );
  const update = useUpdateUserConfig();

  return (
    <SettingItemTab title={t('editor_toolbar')} controlWidth="xs">
      <Select
        value={readTaskEditorToolbarMode(data)}
        onValueChange={(value) =>
          update.mutate({
            configId: TASK_EDITOR_TOOLBAR_CONFIG_ID,
            value: readTaskEditorToolbarMode(value),
          })
        }
        disabled={isLoading || update.isPending}
      >
        <SelectTrigger aria-label={t('editor_toolbar')} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="always">{t('editor_toolbar_always')}</SelectItem>
          <SelectItem value="on_demand">
            {t('editor_toolbar_on_demand')}
          </SelectItem>
        </SelectContent>
      </Select>
    </SettingItemTab>
  );
}

/** How task cards and the task editor present a task. */
export function TaskDisplaySettings() {
  const t = useTranslations('settings.tasks');

  return (
    <>
      <BooleanSetting
        configId={TASKS_SHOW_TASK_IDENTIFIER_CONFIG_ID}
        defaultValue={DEFAULT_SHOW_TASK_IDENTIFIER}
        description={t('show_task_identifier_description')}
        title={t('show_task_identifier')}
      />
      <BooleanSetting
        configId={TASK_DETAILS_DEFAULT_EXPANDED_CONFIG_ID}
        defaultValue={DEFAULT_TASK_DETAILS_EXPANDED}
        description={t('expand_task_details_description')}
        title={t('expand_task_details')}
      />
      <EditorToolbarSetting />
    </>
  );
}
