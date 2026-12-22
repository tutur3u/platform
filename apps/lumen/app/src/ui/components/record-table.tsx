import {
  createColumnHelper,
  createSortedRowModel,
  type RowSelectionState,
  rowSelectionFeature,
  rowSortingFeature,
  type SortingState,
  sortFn_alphanumeric,
  sortFn_basic,
  tableFeatures,
  useTable,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowDown, ArrowUp, ArrowUpDown } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { cn } from '@tuturuuu/utils/format';
import { useMemo, useRef } from 'react';
import { useI18n } from '../i18n';
import { splitTags, tagField, taskFields, taskStatus, todayIso } from '../lib/records';
import type { Collection, Field, RecordData, StoredRecord } from '../types';
import { useDensity } from '../settings-api';
import { RelationChips } from './relation-input';
import { CellEditor } from './cell-editor';

const features = tableFeatures({
  rowSortingFeature,
  rowSelectionFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { alphanumeric: sortFn_alphanumeric, basic: sortFn_basic },
});
const column = createColumnHelper<typeof features, StoredRecord>();

const ROW_HEIGHTS = { comfortable: 44, compact: 34 } as const;

export interface RecordTableProps {
  collection: Collection;
  records: StoredRecord[];
  sorting: SortingState;
  onSortingChange: (sorting: SortingState) => void;
  selection: RowSelectionState;
  onSelectionChange: (selection: RowSelectionState) => void;
  highlighted: Set<string>;
  activeId?: string;
  onOpen: (record: StoredRecord) => void;
  onSave: (record: StoredRecord, data: RecordData) => Promise<boolean>;
  onTag: (tag: string) => void;
  /** The order rows are shown in, for previous and next in the record panel. */
  onOrderChange?: (ids: string[]) => void;
}

export function RecordTable(props: RecordTableProps) {
  const { collection, records, sorting, selection, highlighted, activeId } = props;
  const { t, fieldLabel, optionLabel } = useI18n();
  const tags = tagField(collection.fields);
  const tasks = taskFields(collection.fields);
  const today = todayIso();

  const columns = useMemo(
    () => column.columns([
      column.display({
        id: 'select',
        header: ({ table }) => (
          <Checkbox
            aria-label={t('records.selectAll')}
            checked={table.getIsAllRowsSelected() ? true : table.getIsSomeRowsSelected() ? 'indeterminate' : false}
            onCheckedChange={(value) => table.toggleAllRowsSelected(value === true)}
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            aria-label={t('records.selectOne')}
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(value === true)}
            onClick={(event) => event.stopPropagation()}
          />
        ),
        enableSorting: false,
      }),
      ...collection.fields.map((field, index) =>
        column.accessor((record) => sortValue(field, record.data[field.key]), {
          id: field.key,
          header: () => fieldLabel(collection, field),
          sortFn: field.type === 'number' || field.type === 'boolean' ? 'basic' : 'alphanumeric',
          sortUndefined: 'last',
          cell: ({ row }) => (
            <CellEditor
              collection={collection}
              field={field}
              record={row.original}
              primary={index === 0}
              onOpen={() => props.onOpen(row.original)}
              onSave={(data) => props.onSave(row.original, data)}
              display={
                field === tags ? (
                  <span className="flex gap-1 overflow-hidden">
                    {splitTags(row.original.data[field.key]).map((tag) => (
                      <Badge key={tag} variant="secondary" asChild>
                        <button
                          type="button"
                          className="cursor-pointer"
                          onClick={(event) => {
                            event.stopPropagation();
                            props.onTag(tag);
                          }}
                        >
                          {tag}
                        </button>
                      </Badge>
                    ))}
                  </span>
                ) : tasks && field === tasks.due && taskStatus(row.original.data, tasks, today) === 'overdue' ? (
                  <Badge variant="error">{String(row.original.data[field.key])}</Badge>
                ) : field.type === 'relation' ? (
                  <RelationChips field={field} value={row.original.data[field.key] ?? null} />
                ) : field.type === 'choice' && row.original.data[field.key] ? (
                  <Badge variant="outline">{optionLabel(collection, String(row.original.data[field.key]))}</Badge>
                ) : undefined
              }
            />
          ),
        })
      ),
    ]),
    // The editor reads the latest callbacks through props on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [collection, t, fieldLabel, optionLabel, tags, tasks, today, props.onOpen, props.onSave, props.onTag]
  );

  const table = useTable({
    features,
    columns,
    data: records,
    getRowId: (record) => record.id,
    state: { sorting, rowSelection: selection },
    onSortingChange: (updater) => props.onSortingChange(typeof updater === 'function' ? updater(sorting) : updater),
    onRowSelectionChange: (updater) =>
      props.onSelectionChange(typeof updater === 'function' ? updater(selection) : updater),
  });

  const rows = table.getRowModel().rows;
  const order = rows.map((row) => row.id).join(',');
  const lastOrder = useRef('');
  if (order !== lastOrder.current) {
    lastOrder.current = order;
    queueMicrotask(() => props.onOrderChange?.(rows.map((row) => row.id)));
  }

  const ROW_HEIGHT = ROW_HEIGHTS[useDensity()];
  const scroller = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
  });
  const items = virtual.getVirtualItems();
  const padTop = items[0]?.start ?? 0;
  const padBottom = virtual.getTotalSize() - (items.at(-1)?.end ?? 0);
  const headerGroup = table.getHeaderGroups()[0];

  return (
    <div ref={scroller} className="max-h-[calc(100vh-15rem)] min-h-48 overflow-auto rounded-lg border bg-card">
      <table className="w-full caption-bottom border-separate border-spacing-0 text-sm" aria-rowcount={rows.length + 1}>
        <thead className="sticky top-0 z-10 bg-card">
          <tr>
            {headerGroup?.headers.map((header) => {
              const sorted = header.column.getIsSorted();
              const label = header.column.columnDef.header;
              return (
                <th
                  key={header.id}
                  scope="col"
                  aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined}
                  className={cn(
                    'h-10 border-b px-3 text-left align-middle font-medium text-muted-foreground',
                    header.id === 'select' && 'w-10 px-3'
                  )}
                >
                  {header.column.getCanSort() ? (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={header.column.getToggleSortingHandler()}
                    >
                      <table.FlexRender header={header} />
                      {sorted === 'asc' ? (
                        <ArrowUp className="size-3.5" aria-hidden="true" />
                      ) : sorted === 'desc' ? (
                        <ArrowDown className="size-3.5" aria-hidden="true" />
                      ) : (
                        <ArrowUpDown className="size-3.5 opacity-40" aria-hidden="true" />
                      )}
                    </button>
                  ) : typeof label === 'function' || label ? (
                    <table.FlexRender header={header} />
                  ) : null}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {padTop > 0 && (
            <tr aria-hidden="true">
              <td style={{ height: padTop }} />
            </tr>
          )}
          {items.map((item) => {
            const row = rows[item.index];
            if (!row) return null;
            return (
              <tr
                key={row.id}
                data-state={row.getIsSelected() ? 'selected' : undefined}
                aria-selected={row.getIsSelected()}
                className={cn(
                  'group transition-colors hover:bg-muted/50 data-[state=selected]:bg-muted',
                  highlighted.has(row.id) && 'bg-primary/5',
                  activeId === row.id && 'bg-accent'
                )}
                style={{ height: ROW_HEIGHT }}
              >
                {row.getAllCells().map((cell) => (
                  <td key={cell.id} className="max-w-[28rem] border-b px-3 py-1.5 align-middle">
                    {row.original.synthetic && cell.column.id === collection.fields[0]?.key ? (
                      <div className="flex min-w-0 items-center gap-2">
                        <table.FlexRender cell={cell} />
                        <Badge variant="outline" className="shrink-0 px-1.5 py-0 text-muted-foreground text-xs">
                          {t('populate.synthetic')}
                        </Badge>
                      </div>
                    ) : <table.FlexRender cell={cell} />}
                  </td>
                ))}
              </tr>
            );
          })}
          {padBottom > 0 && (
            <tr aria-hidden="true">
              <td style={{ height: padBottom }} />
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function sortValue(field: Field, value: unknown) {
  if (value === null || value === undefined || value === '') return undefined;
  if (field.type === 'boolean') return value ? 1 : 0;
  return value as string | number;
}
