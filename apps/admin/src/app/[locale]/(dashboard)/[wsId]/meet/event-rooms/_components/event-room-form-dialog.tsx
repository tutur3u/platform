'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { MeetEventRoom } from '@tuturuuu/internal-api/infrastructure/meet-event-rooms';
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
  FormField,
  FormItem,
  FormLabel,
} from '@tuturuuu/ui/form';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useForm } from 'react-hook-form';
import {
  EVENT_ROOM_FORM_DEFAULTS,
  type EventRoomFormValues,
  eventRoomFormSchema,
  eventRoomToFormValues,
  formValuesToEventRoomInput,
  slugifyEventRoomTitle,
} from '../_lib/event-room-form-schema';
import { isSlugConflict, useSaveEventRoom } from '../_lib/event-room-queries';
import { EventRoomFormSections } from './event-room-form-sections';
import { LocalizedFormMessage } from './localized-form-message';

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
  const save = useSaveEventRoom(room?.id);
  const form = useForm<EventRoomFormValues>({
    resolver: zodResolver(eventRoomFormSchema),
    defaultValues: room
      ? eventRoomToFormValues(room)
      : EVENT_ROOM_FORM_DEFAULTS,
  });

  const submit = (values: EventRoomFormValues) =>
    save.mutateAsync(formValuesToEventRoomInput(values)).then(
      ({ room: saved }) => {
        toast.success(room ? t('saved') : t('created'));
        onSaved(saved);
      },
      (error: unknown) => {
        if (isSlugConflict(error)) {
          form.setError('slug', { message: 'slug_taken' });
          return;
        }
        toast.error(t('save_failed'));
      }
    );

  return (
    <Form {...form}>
      <form
        noValidate
        onSubmit={form.handleSubmit(submit)}
        className="space-y-6"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            control={form.control}
            name="title"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('field_title')}</FormLabel>
                <FormControl>
                  <Input
                    {...field}
                    placeholder={t('title_placeholder')}
                    onChange={(event) => {
                      field.onChange(event);
                      if (!room && !form.getFieldState('slug').isDirty)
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
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={t('slug_placeholder')}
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
