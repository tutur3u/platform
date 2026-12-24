import { useForm } from '@tanstack/react-form';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Plus, Trash2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { IconPicker } from './icon-picker';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import { toast } from '@tuturuuu/ui/sonner';
import { useId, useRef } from 'react';
import { FIELD_TYPES } from '../../domain/field-types';
import { api } from '../api';
import { useI18n } from '../i18n';
import { fieldKey } from '../../domain/field-keys';
import { defaultIconName } from '../lib/dataset-icons';
import { collectionsQuery } from '../queries';
import type { Collection, Field, FieldType } from '../types';

interface DraftField {
  /** Kept for a field that already exists, so its values stay attached. */
  key?: string;
  label: string;
  type: FieldType;
  options: string;
  /** For a relation: the collection it links to. */
  target: string;
}

export interface DatasetTemplate {
  name: string;
  fields: Field[];
}

const toDraft = (field: Field): DraftField => ({
  key: field.key,
  label: field.label,
  type: field.type,
  options: field.options?.join(', ') ?? '',
  target: field.target ?? '',
});

/** Creates a dataset, or edits a dataset's name and fields. */
export function DatasetDialog({
  open,
  onOpenChange,
  collection,
  template,
  name,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The dataset to edit; a new one is created without it. */
  collection?: Collection;
  template?: DatasetTemplate;
  /** What a new one is called to begin with. */
  name?: string;
  onCreated?: (id: string) => void;
}) {
  const typed = useRef(false);
  return (
    <Dialog open={open} onOpenChange={(next) => { typed.current = false; onOpenChange(next); }}>
      {/* A click beside the window by accident keeps what was typed. */}
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl" onInput={() => { typed.current = true; }} onInteractOutside={(event) => { if (typed.current) event.preventDefault(); }}>
        {open && <DatasetForm collection={collection} template={template} name={name} onDone={() => { typed.current = false; onOpenChange(false); }} onCreated={onCreated} />}
      </DialogContent>
    </Dialog>
  );
}

function DatasetForm({ collection, template, name, onDone, onCreated }: {
  collection?: Collection; template?: DatasetTemplate; name?: string; onDone: () => void; onCreated?: (id: string) => void;
}) {
  const { t, errorMessage, collectionName } = useI18n();
  const collections = useQuery(collectionsQuery);
  const navigate = useNavigate();
  const client = useQueryClient();
  const nameId = useId();
  const source = collection ?? template;

  const form = useForm({
    defaultValues: {
      name: source?.name ?? name ?? '',
      icon: collection?.icon ?? null as string | null,
      fields: source ? source.fields.map((field) => ({ ...toDraft(field), key: collection ? field.key : undefined })) : [{ label: '', type: 'text', options: '', target: '' } as DraftField],
    },
    onSubmit: async ({ value }) => {
      const taken = new Set(value.fields.flatMap((field) => (field.key ? [field.key] : [])));
      const fields = value.fields.map((field) => {
        const key = field.key ?? fieldKey(field.label, taken);
        taken.add(key);
        return {
          key,
          label: field.label.trim(),
          type: field.type,
          ...(field.type === 'choice'
            ? { options: field.options.split(',').map((option) => option.trim()).filter(Boolean) }
            : {}),
          ...(field.type === 'relation' ? { target: field.target } : {}),
        };
      });
      try {
        const saved = collection
          ? await api<Collection>(`/api/collections/${collection.id}`, { method: 'PATCH', body: { name: value.name, fields, icon: value.icon } })
          : await api<Collection>('/api/collections', { method: 'POST', body: { name: value.name, fields, icon: value.icon } });
        await client.invalidateQueries({ queryKey: ['collections'] });
        toast.success(collection ? t('dataset.saved') : t('dataset.created', { name: saved.name }));
        onDone();
        if (!collection) {
          if (onCreated) onCreated(saved.id);
          else void navigate({ to: '/c/$collectionId', params: { collectionId: saved.id } });
        }
      } catch (error) {
        toast.error(errorMessage(error));
      }
    },
  });

  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <DialogHeader>
        <DialogTitle>{collection ? t('dataset.editTitle') : t('dataset.title')}</DialogTitle>
        <DialogDescription>{t('dataset.help')}</DialogDescription>
      </DialogHeader>
      <form.Field
        name="name"
        validators={{ onSubmit: ({ value }) => (value.trim() ? undefined : t('error.invalid_name')) }}
      >
        {(field) => (
          <div className="space-y-2">
            <Label htmlFor={nameId}>{t('dataset.name')}</Label>
            <div className="flex items-center gap-2">
            <form.Field name="icon">
              {(icon) => (
                <div className="collection-header-icon">
                  <IconPicker value={icon.state.value} fallback={defaultIconName({ kind: 'dataset', name: field.state.value })} onChange={icon.handleChange}
                    label={t('icon.change', { name: field.state.value.trim() || t('dataset.name') })} />
                </div>
              )}
            </form.Field>
            <Input
              id={nameId}
              maxLength={120}
              value={field.state.value}
              placeholder={t('dataset.namePlaceholder')}
              aria-invalid={field.state.meta.errors.length > 0}
              onBlur={field.handleBlur}
              onChange={(event) => field.handleChange(event.target.value)}
            />
            </div>
            {field.state.meta.errors[0] && <p className="text-destructive text-sm">{String(field.state.meta.errors[0])}</p>}
          </div>
        )}
      </form.Field>
      <fieldset className="space-y-3">
        <legend className="mb-2 font-medium text-sm">{t('dataset.fields')}</legend>
        <form.Field name="fields" mode="array">
          {(list) => (
            <>
              {list.state.value.map((_, index) => (
                <div key={index} className="grid grid-cols-[1fr_9rem_auto] items-start gap-2">
                  <form.Field
                    name={`fields[${index}].label`}
                    validators={{ onSubmit: ({ value }) => (value.trim() ? undefined : t('dataset.fieldName')) }}
                  >
                    {(field) => (
                      <Input
                        maxLength={80}
                        value={field.state.value}
                        aria-label={t('dataset.fieldName')}
                        aria-invalid={field.state.meta.errors.length > 0}
                        placeholder={index === 0 ? t('dataset.titlePlaceholder') : t('dataset.fieldNamePlaceholder')}
                        onChange={(event) => field.handleChange(event.target.value)}
                      />
                    )}
                  </form.Field>
                  <form.Field name={`fields[${index}].type`}>
                    {(field) => (
                      <Select value={field.state.value} onValueChange={(value) => field.handleChange(value as FieldType)}>
                        <SelectTrigger aria-label={t('dataset.fieldType')} className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {FIELD_TYPES.filter((type) => index > 0 || type !== 'relation').map((type) => (
                            <SelectItem key={type} value={type}>
                              {t(`type.${type}`)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </form.Field>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t('dataset.removeField')}
                    disabled={list.state.value.length <= 1}
                    onClick={() => list.removeValue(index)}
                  >
                    <Trash2 />
                  </Button>
                  <form.Subscribe selector={(state) => state.values.fields[index]?.type}>
                    {(type) =>
                      type === 'choice' ? (
                        <form.Field
                          name={`fields[${index}].options`}
                          validators={{ onSubmit: ({ value }) => (value.trim() ? undefined : t('dataset.options')) }}
                        >
                          {(field) => (
                            <Input
                              className="col-span-2"
                              value={field.state.value}
                              aria-label={t('dataset.options')}
                              aria-invalid={field.state.meta.errors.length > 0}
                              placeholder={t('dataset.optionsPlaceholder')}
                              onChange={(event) => field.handleChange(event.target.value)}
                            />
                          )}
                        </form.Field>
                      ) : type === 'relation' ? (
                        <form.Field
                          name={`fields[${index}].target`}
                          validators={{ onSubmit: ({ value }) => (value ? undefined : t('dataset.linksTo')) }}
                        >
                          {(field) => (
                            <Select value={field.state.value || undefined} onValueChange={field.handleChange}>
                              <SelectTrigger
                                className="col-span-2 w-full"
                                aria-label={t('dataset.linksTo')}
                                aria-invalid={field.state.meta.errors.length > 0}
                              >
                                <SelectValue placeholder={t('dataset.linksTo')} />
                              </SelectTrigger>
                              <SelectContent>
                                {(collections.data ?? []).map((item) => (
                                  <SelectItem key={item.id} value={item.id}>
                                    {collectionName(item)}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          )}
                        </form.Field>
                      ) : null
                    }
                  </form.Subscribe>
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={list.state.value.length >= 30}
                onClick={() => list.pushValue({ label: '', type: 'text', options: '', target: '' })}
              >
                <Plus aria-hidden="true" />
                {t('dataset.addField')}
              </Button>
            </>
          )}
        </form.Field>
      </fieldset>
      {collection && <p className="text-muted-foreground text-xs">{t('dataset.editNote')}</p>}
      <DialogFooter>
        <form.Subscribe selector={(state) => state.isSubmitting}>
          {(submitting) => (
            <Button type="submit" disabled={submitting}>
              {collection ? t('app.save') : t('dataset.create')}
            </Button>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  );
}
