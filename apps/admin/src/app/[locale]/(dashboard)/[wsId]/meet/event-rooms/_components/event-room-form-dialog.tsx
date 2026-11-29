'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  type MeetEventRoom,
  meetEventRoomErrorCode,
} from '@tuturuuu/internal-api/infrastructure/meet-event-rooms';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
} from '@tuturuuu/ui/form';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { type UseFormReturn, useForm } from 'react-hook-form';
import {
  EVENT_ROOM_FORM_DEFAULTS,
  type EventRoomFormField,
  type EventRoomFormValues,
  eventRoomFormSchema,
  eventRoomToFormValues,
  formValuesToCreateInput,
  formValuesToUpdate,
  slugifyEventRoomTitle,
} from '../_lib/event-room-form-schema';
import {
  eventRoomMutationMessage,
  useCreateEventRoom,
  useUpdateEventRoom,
} from '../_lib/event-room-queries';
import { EventRoomFormSections } from './event-room-form-sections';
import { EventRoomWorkspaceField } from './event-room-workspace-field';
import { LocalizedFormMessage } from './localized-form-message';

/** Conflicts the API reports against a single field. */
const FIELD_CONFLICTS: Record<string, [EventRoomFormField, string]> = {
  slug_taken: ['slug', 'slug_taken'],
  alias_conflict: ['shortSlug', 'alias_conflict'],
  alias_not_found: ['shortSlug', 'alias_not_found'],
};

function markInvalid(
  form: UseFormReturn<EventRoomFormValues>,
  fields: EventRoomFormField[]
) {
  for (const field of fields)
    form.setError(field, {
      message: field === 'shortSlug' ? 'short_slug_format' : 'invalid_field',
    });
}

export function EventRoomForm({
  room,
  onSaved,
  onCancel,
}: {
  room?: MeetEventRoom;
  onSaved: (room: MeetEventRoom) => void;
  onCancel: () => void;
}) {
  const t = useTranslations('meet-event-rooms');
  const create = useCreateEventRoom();
  const update = useUpdateEventRoom(room?.slug ?? '');
  const form = useForm<EventRoomFormValues>({
    resolver: zodResolver(eventRoomFormSchema),
    defaultValues: room
      ? eventRoomToFormValues(room)
      : EVENT_ROOM_FORM_DEFAULTS,
  });
  const locked = Boolean(room);

  const fail = (error: unknown) => {
    const conflict = FIELD_CONFLICTS[meetEventRoomErrorCode(error) ?? ''];
    if (conflict) {
      form.setError(conflict[0], { message: conflict[1] });
      return;
    }
    toast.error(t(`mutation_errors.${eventRoomMutationMessage(error)}`));
  };

  const submit = async (values: EventRoomFormValues) => {
    if (!room) {
      const result = formValuesToCreateInput(values);
      if (!result.ok) return markInvalid(form, result.fields);
      return create.mutateAsync(result.payload).then(({ room: saved }) => {
        toast.success(t('created'));
        onSaved(saved);
      }, fail);
    }
    const result = formValuesToUpdate(values, form.formState.dirtyFields);
    if (!result) return onSaved(room);
    if (!result.ok) return markInvalid(form, result.fields);
    return update.mutateAsync(result.payload).then(({ room: saved }) => {
      toast.success(t('saved'));
      onSaved(saved);
    }, fail);
  };

  return (
    <Form {...form}>
      <form
        noValidate
        onSubmit={form.handleSubmit(submit)}
        className="space-y-6"
      >
        <FormField
          control={form.control}
          name="wsId"
          render={({ field, fieldState }) => (
            <FormItem>
              <FormLabel htmlFor="event-room-workspace">
                {t('field_workspace')}
              </FormLabel>
              <EventRoomWorkspaceField
                id="event-room-workspace"
                value={field.value}
                locked={locked}
                invalid={Boolean(fieldState.error)}
                onChange={field.onChange}
              />
              <FormDescription>{t('workspace_hint')}</FormDescription>
              <LocalizedFormMessage />
            </FormItem>
          )}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            control={form.control}
            name="title"
            render={({ field }) => (
              <FormItem className="sm:col-span-2">
                <FormLabel>{t('field_title')}</FormLabel>
                <FormControl>
                  <Input
                    {...field}
                    placeholder={t('title_placeholder')}
                    onChange={(event) => {
                      field.onChange(event);
                      if (!locked && !form.getFieldState('slug').isDirty)
                        form.setValue(
                          'slug',
                          slugifyEventRoomTitle(event.target.value)
                        );
                    }}
                  />
                </FormControl>
                <LocalizedFormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="slug"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('field_slug')}</FormLabel>
                <FormControl>
                  <Input
                    {...field}
                    disabled={locked}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={t('slug_placeholder')}
                  />
                </FormControl>
                <LocalizedFormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="shortSlug"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('field_short_slug')}</FormLabel>
                <FormControl>
                  <Input
                    {...field}
                    disabled={locked}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={form.watch('slug') || t('slug_placeholder')}
                  />
                </FormControl>
                <LocalizedFormMessage />
              </FormItem>
            )}
          />
        </div>
        <EventRoomFormSections control={form.control} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            {t('cancel')}
          </Button>
          <Button type="submit" disabled={form.formState.isSubmitting}>
            {room ? t('save') : t('create')}
          </Button>
        </DialogFooter>
      </form>
    </Form>
  );
}

export function EventRoomFormDialog({
  open,
  onOpenChange,
  room,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  room?: MeetEventRoom;
  onCreated?: (room: MeetEventRoom) => void;
}) {
  const t = useTranslations('meet-event-rooms');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {room ? t('edit_title') : t('create_title')}
          </DialogTitle>
          <DialogDescription>{t('form_description')}</DialogDescription>
        </DialogHeader>
        {open && (
          <EventRoomForm
            room={room}
            onCancel={() => onOpenChange(false)}
            onSaved={(saved) => {
              onOpenChange(false);
              if (!room) onCreated?.(saved);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
