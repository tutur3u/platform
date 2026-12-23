'use client';

import { Bell, CheckSquare, Mail } from '@tuturuuu/icons';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { useWatch } from '@tuturuuu/ui/hooks/use-form';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { FieldLabel } from '../form-icons';
import {
  FORM_NOTIFICATION_EMAILS_MAX_COUNT,
  FORM_TASK_TITLE_PREFIX_MAX_LENGTH,
} from '../schema';
import type { WorkspaceTaskListOption } from '../server/submission-actions';
import { SettingsSection } from './settings-section';
import type { StudioForm } from './studio-utils';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parseNotificationEmails(raw: string): string[] {
  return [
    ...new Set(
      raw
        .split(/[\n,;]+/)
        .map((entry) => entry.trim().toLowerCase())
        .filter((entry) => EMAIL_PATTERN.test(entry))
    ),
  ].slice(0, FORM_NOTIFICATION_EMAILS_MAX_COUNT);
}

/**
 * Team notification emails and automatic Tuturuuu Tasks card creation on
 * submission. Stored in `forms.settings` JSONB and stripped from public
 * respondent payloads on the server.
 */
export function NotificationsSettingsSection({
  form,
  canManageProjects,
  workspaceTaskLists,
}: {
  form: StudioForm;
  /** Task automation is hidden without it; the server refuses the change. */
  canManageProjects: boolean;
  workspaceTaskLists: WorkspaceTaskListOption[];
}) {
  const t = useTranslations('forms');
  const notificationEmails = useWatch({
    control: form.control,
    name: 'settings.notificationEmails',
  });
  const autoCreateTask = useWatch({
    control: form.control,
    name: 'settings.autoCreateTask',
  });

  const normalizedEmails = (notificationEmails ?? []).join(', ');
  const [emailsDraft, setEmailsDraft] = useState(normalizedEmails);

  useEffect(() => {
    setEmailsDraft(normalizedEmails);
  }, [normalizedEmails]);

  const taskEnabled = Boolean(autoCreateTask?.enabled);
  const selectedListId = autoCreateTask?.listId ?? '';
  const titlePrefix = autoCreateTask?.titlePrefix ?? '';

  return (
    <SettingsSection
      description={t('settings.notifications_description')}
      icon={Bell}
      title={t('settings.notifications_and_tasks')}
      value="notifications-and-tasks"
    >
      <div className="space-y-5">
        <div className="space-y-2">
          <Label htmlFor="form-notification-emails">
            <FieldLabel icon={Mail}>
              {t('settings.notification_emails')}
            </FieldLabel>
          </Label>
          <Input
            id="form-notification-emails"
            value={emailsDraft}
            placeholder="team@tuturuuu.com, sales@tuturuuu.com"
            onChange={(event) => {
              const nextValue = event.target.value;
              setEmailsDraft(nextValue);
              form.setValue(
                'settings.notificationEmails',
                parseNotificationEmails(nextValue),
                { shouldDirty: true }
              );
            }}
          />
          <p className="text-muted-foreground text-xs">
            {t('settings.notification_emails_hint', {
              max: FORM_NOTIFICATION_EMAILS_MAX_COUNT,
            })}
          </p>
        </div>

        {canManageProjects ? (
          <div className="space-y-4 rounded-xl border p-4">
            <label className="flex cursor-pointer items-start gap-3">
              <Checkbox
                checked={taskEnabled}
                onCheckedChange={(checked) =>
                  form.setValue(
                    'settings.autoCreateTask.enabled',
                    Boolean(checked),
                    { shouldDirty: true }
                  )
                }
              />
              <span className="space-y-1">
                <span className="flex items-center gap-1.5 font-medium text-sm">
                  <CheckSquare className="h-4 w-4" />
                  {t('settings.auto_create_task')}
                </span>
                <span className="block text-muted-foreground text-xs">
                  {t('settings.auto_create_task_hint')}
                </span>
              </span>
            </label>

            {taskEnabled ? (
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label>{t('settings.auto_create_task_list')}</Label>
                  <Select
                    value={selectedListId || '__none__'}
                    onValueChange={(value) =>
                      form.setValue(
                        'settings.autoCreateTask.listId',
                        value === '__none__' ? null : value,
                        { shouldDirty: true }
                      )
                    }
                  >
                    <SelectTrigger>
                      <SelectValue
                        placeholder={t(
                          'settings.auto_create_task_list_placeholder'
                        )}
                      />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">
                        {t('settings.auto_create_task_list_none')}
                      </SelectItem>
                      {workspaceTaskLists.map((list) => (
                        <SelectItem key={list.id} value={list.id}>
                          {list.boardName} / {list.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="form-task-title-prefix">
                    {t('settings.auto_create_task_prefix')}
                  </Label>
                  <Input
                    id="form-task-title-prefix"
                    maxLength={FORM_TASK_TITLE_PREFIX_MAX_LENGTH}
                    value={titlePrefix}
                    placeholder="[Consultation]"
                    onChange={(event) =>
                      form.setValue(
                        'settings.autoCreateTask.titlePrefix',
                        event.target.value,
                        { shouldDirty: true }
                      )
                    }
                  />
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </SettingsSection>
  );
}
