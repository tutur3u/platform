import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import { api } from '../api';
import { useI18n } from '../i18n';
import { defaultIconName } from '../lib/dataset-icons';
import type { Collection } from '../types';
import { CollectionIcon } from './collection-icon';
import { IconPicker } from './icon-picker';

/** The collection's icon as a button that chooses a new one and saves it right away. */
export function CollectionIconPicker({ collection }: { collection: Collection }) {
  const { t, collectionName, errorMessage } = useI18n();
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: (icon: string | null) => api<Collection>(`/api/collections/${collection.id}`, { method: 'PATCH', body: { icon } }),
    onMutate: (icon) => {
      // Show the choice at once everywhere the collection appears; a failure restores it.
      const prior = client.getQueryData<Collection[]>(['collections']);
      client.setQueryData<Collection[]>(['collections'], (list) => list?.map((item) => item.id === collection.id ? { ...item, icon } : item));
      return { prior };
    },
    onError: (error, _icon, context) => {
      if (context?.prior) client.setQueryData(['collections'], context.prior);
      toast.error(errorMessage(error));
    },
    onSettled: () => client.invalidateQueries({ queryKey: ['collections'] }),
  });
  return (
    <IconPicker value={collection.icon} fallback={defaultIconName(collection.kind)} disabled={save.isPending}
      label={t('icon.change', { name: collectionName(collection) })}
      onChange={(icon) => { if (icon !== (collection.icon ?? null)) save.mutate(icon); }}>
      <CollectionIcon collection={collection} className="size-5" />
    </IconPicker>
  );
}
