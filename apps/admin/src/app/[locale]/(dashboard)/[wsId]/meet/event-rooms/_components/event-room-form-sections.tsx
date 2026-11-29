'use client';

import {
  MEET_EVENT_ROOM_ACCESS_MODES,
  MEET_EVENT_ROOM_ACTIVITIES,
} from '@tuturuuu/internal-api/infrastructure/meet-event-rooms';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
} from '@tuturuuu/ui/form';
import { Input } from '@tuturuuu/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { Switch } from '@tuturuuu/ui/switch';
import { useTranslations } from 'next-intl';
import { type Control, useWatch } from 'react-hook-form';
import type { EventRoomFormValues } from '../_lib/event-room-form-schema';
import { AllowlistEditor } from './allowlist-editor';
import { HostPicker } from './host-picker';
import { LocalizedFormMessage } from './localized-form-message';

const TOGGLES = [
  'waitingRoom',
  'recording',
  'transcription',
  'mira',
  'pinnedQr',
] as const;

export function EventRoomFormSections({
  control,
}: {
  control: Control<EventRoomFormValues>;
}) {
  const t = useTranslations('meet-event-rooms');
  const accessMode = useWatch({ control, name: 'accessMode' });

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          control={control}
          name="accessMode"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('field_access')}</FormLabel>
              <Select value={field.value} onValueChange={field.onChange}>
                <FormControl>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  {MEET_EVENT_ROOM_ACCESS_MODES.map((mode) => (
                    <SelectItem key={mode} value={mode}>
                      {t(`access_${mode}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormItem>
          )}
        />
        <FormField
          control={control}
          name="capacity"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('field_capacity')}</FormLabel>
              <FormControl>
                <Input
                  {...field}
                  inputMode="numeric"
                  placeholder={t('capacity_placeholder')}
                />
              </FormControl>
              <LocalizedFormMessage />
            </FormItem>
          )}
        />
      </div>
      <FormField
        control={control}
        name="hosts"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t('field_hosts')}</FormLabel>
            <HostPicker
              id="event-room-hosts"
              value={field.value}
              onChange={field.onChange}
            />
            <LocalizedFormMessage />
          </FormItem>
        )}
      />
      {accessMode === 'allowlist' && (
        <FormField
          control={control}
          name="allowlist"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('field_allowlist')}</FormLabel>
              <AllowlistEditor
                id="event-room-allowlist"
                value={field.value}
                onChange={field.onChange}
              />
              <LocalizedFormMessage />
            </FormItem>
          )}
        />
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        {TOGGLES.map((name) => (
          <FormField
            key={name}
            control={control}
            name={name}
            render={({ field }) => (
              <FormItem className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
                <div className="min-w-0 space-y-0.5">
                  <FormLabel>{t(`toggle_${name}`)}</FormLabel>
                  <FormDescription>{t(`toggle_${name}_hint`)}</FormDescription>
                </div>
                <FormControl>
                  <Switch
                    checked={field.value}
                    onCheckedChange={field.onChange}
                  />
                </FormControl>
              </FormItem>
            )}
          />
        ))}
      </div>
      <FormField
        control={control}
        name="defaultActivities"
        render={({ field }) => (
          <FormItem>
            <fieldset>
              <legend className="mb-2 font-medium text-sm">
                {t('field_activities')}
              </legend>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {MEET_EVENT_ROOM_ACTIVITIES.map((activity) => {
                  const id = `event-room-activity-${activity}`;
                  const checked = field.value.includes(activity);
                  return (
                    <label
                      key={activity}
                      htmlFor={id}
                      className="flex items-center gap-2 text-sm"
                    >
                      <Checkbox
                        id={id}
                        checked={checked}
                        onCheckedChange={(next) =>
                          field.onChange(
                            next === true
                              ? [...field.value, activity]
                              : field.value.filter((item) => item !== activity)
                          )
                        }
                      />
                      {t(`activity_${activity}`)}
                    </label>
                  );
                })}
              </div>
            </fieldset>
          </FormItem>
        )}
      />
    </>
  );
}
