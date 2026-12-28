import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import {
  addInside,
  type ItemApp,
  itemsKey,
  itemsQuery,
  moveItem,
} from '../../office/calls';
import { useWhy } from '../../office/item-page';
import { oneAtATime } from '../../office/signal';
import { onChange } from '../../this-mac';
import { type DocText, newDoc } from './text';
import { above, type Leaf, type Shown, treeOf } from './tree';

/** The documents as a list shows them, and what can be done with one there. */
export function useDocsPages(
  of: ItemApp<DocText>,
  typed: string,
  open: string | undefined
) {
  const { language } = useI18n();
  const reason = useWhy();
  const client = useQueryClient();
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const search = typed.trim();
  const all = useQuery(itemsQuery(of, ''));
  const found = useQuery({
    ...itemsQuery(of, search),
    enabled: search !== '',
    placeholderData: keepPreviousData,
  });
  const leaves = all.data as Leaf[] | undefined;
  const { isError, refetch } = search ? found : all;
  const rows = useMemo<Shown[] | undefined>(
    () =>
      search
        ? found.data?.map(({ id, title, line }) => ({
            id,
            title,
            line,
            parent: null,
            position: 0,
            changed_at: 0,
            level: 0,
            hasInside: false,
            isUnfolded: false,
          }))
        : leaves && treeOf(leaves, unfolded, language),
    [search, found.data, leaves, unfolded, language]
  );
  /** False while the rows are still those of the words before. */
  const isAnswered =
    isError || (rows !== undefined && !(search && found.isPlaceholderData));
  // What is open shows in the list. Once: after that the person may fold it away.
  const shownFor = useRef<string>(undefined);
  useEffect(() => {
    if (!leaves || !open || shownFor.current === open) return;
    if (!leaves.some(({ id }) => id === open)) return;
    shownFor.current = open;
    const parents = above(leaves, open);
    if (parents.length) setUnfolded((old) => new Set([...old, ...parents]));
  }, [leaves, open]);
  // After an unlock as well, when the first reading may have been cut off.
  useEffect(() => {
    const queryKey = itemsKey(of.kind);
    const joined = { cancelRefetch: false };
    return onChange(
      oneAtATime(async () => {
        // A reading that began before the signal may not know the change yet.
        if (client.isFetching({ queryKey }))
          await client.refetchQueries({ queryKey }, joined);
        await client.invalidateQueries({ queryKey }, joined);
      })
    );
  }, [client, of.kind]);
  const refresh = () =>
    client.invalidateQueries({ queryKey: itemsKey(of.kind) });

  return {
    rows,
    isError,
    isAnswered,
    refetch,
    setFold(id: string, isFolded: boolean) {
      setUnfolded((old) => {
        const next = new Set(old);
        if (isFolded) next.delete(id);
        else next.add(id);
        return next;
      });
    },
    /** The id of the new page inside `parent`. Undefined: it was not made. */
    async addPage(parent: string) {
      try {
        const id = await addInside(of.kind, parent, of.write(newDoc()));
        setUnfolded((old) => new Set([...old, parent]));
        return id;
      } catch (error) {
        toast.error(reason(error));
      } finally {
        void refresh();
      }
    },
    async moveUp({ id, changed_at }: Pick<Shown, 'id' | 'changed_at'>) {
      try {
        await moveItem(of.kind, id, null, changed_at);
        return true;
      } catch (error) {
        toast.error(reason(error));
        return false;
      } finally {
        void refresh();
      }
    },
  };
}
