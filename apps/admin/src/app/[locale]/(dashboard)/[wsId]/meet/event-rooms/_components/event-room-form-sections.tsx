'use client';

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
import {
  EVENT_ROOM_ACCESS_MODES,
  EVENT_ROOM_ACTIVITIES,
  EVENT_ROOM_ALLOWLIST_MAX,
  EVENT_ROOM_PEOPLE_MAX,
  type EventRoomFormValues,
} from '../_lib/event-room-form-schema';
import { EventRoomPeoplePicker } from './event-room-people-picker';
import { LocalizedFormMessage } from './localized-form-message';

const TOGGLES = [
  'waitingRoom',
  'recording',
  'transcription',
  'mira',
  'pinnedQr',
] as const;

const PEOPLE = ['hostIds', 'coHostIds'] as const;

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
                  {EVENT_ROOM_ACCESS_MODES.map((mode) => (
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
                <Input {...field} inputMode="numeric" />
              </FormControl>
              <FormDescription>{t('capacity_hint')}</FormDescription>
              <LocalizedFormMessage />
            </FormItem>
          )}
        />
      </div>
      {PEOPLE.map((name) => (
        <FormField
          key={name}
          control={control}
          name={name}
          render={({ field, fieldState }) => (
            <FormItem>
              <FormLabel htmlFor={`event-room-${name}`}>
                {t(`field_${name}`)}
              </FormLabel>
              <EventRoomPeoplePicker
                id={`event-room-${name}`}
                max={EVENT_ROOM_PEOPLE_MAX}
                invalid={fieldState.invalid}
                value={field.value}
                onChange={field.onChange}
              />
              <LocalizedFormMessage />
            </FormItem>
          )}
        />
      ))}
      {accessMode === 'allowlist' && (
        <FormField
          control={control}
          name="allowlistUserIds"
          render={({ field, fieldState }) => (
            <FormItem>
              <FormLabel htmlFor="event-room-allowlist">
                {t('field_allowlist')}
              </FormLabel>
              <FormDescription>{t('allowlist_hint')}</FormDescription>
              <EventRoomPeoplePicker
                id="event-room-allowlist"
                max={EVENT_ROOM_ALLOWLIST_MAX}
                invalid={fieldState.invalid}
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
              <div className="rounded-md border px-3 py-2">
                <FormItem className="flex items-center justify-between">
                  <div className="mr-1 min-w-0 space-y-0.5">
                    <FormLabel>{t(`toggle_${name}`)}</FormLabel>
                    <FormDescription>
                      {t(`toggle_${name}_hint`)}
                    </FormDescription>
                  </div>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                </FormItem>
              </div>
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
                {EVENT_ROOM_ACTIVITIES.map((activity) => {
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
