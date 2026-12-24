import { createColumnHelper, type RowSelectionState, rowSelectionFeature, tableFeatures, useTable } from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ArrowUpDown } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { cn } from '@tuturuuu/utils/format';
import { useMemo } from 'react';
import { useI18n } from '../i18n';
import { splitTags, tagField, taskFields, taskStatus, todayIso } from '../lib/records';
import type { Changes } from '../lib/save-changes';
import type { Collection, StoredRecord } from '../types';
import { RelationChips } from './relation-input';
import { DateText } from './date-text';
import { CellEditor } from './cell-editor';
import { RowMenuButton } from './record-menu';
import { type ListGroup, VirtualTable } from './virtual-table';

const features = tableFeatures({ rowSelectionFeature });
const column = createColumnHelper<typeof features, StoredRecord>();

export interface RecordTableProps {
  collection: Collection;
  fill: boolean;
  /** In the order to show them. */
  records: StoredRecord[];
  /** How deep a record stands below the one it is part of. */
  depths?: ReadonlyMap<string, number>;
  groups?: ListGroup<StoredRecord>[];
  onToggleGroup?: (key: string) => void;
  /** A field's key, with a leading minus for the last or highest first. */
  sort?: string;
  onSort: (sort: string | undefined) => void;
  label: string;
  selection: RowSelectionState;
  onSelectionChange: (selection: RowSelectionState) => void;
  highlighted: Set<string>;
  activeId?: string;
  onOpen: (record: StoredRecord) => void;
  onSave: (record: StoredRecord, changes: Changes) => Promise<boolean>;
  onTag: (tag: string) => void;
}

/** Room before the name of a part. Deeper ones stand like the last. */
const INDENT = [undefined, 'pl-9', 'pl-15', 'pl-21'];

export function RecordTable(props: RecordTableProps) {
  const { collection, records, sort, selection, highlighted, activeId } = props;
  const { t, fieldLabel } = useI18n();
  const tags = tagField(collection.fields);
  const tasks = taskFields(collection.fields);
  const today = todayIso();
  const primary = collection.fields[0]?.key;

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
      }),
      ...collection.fields.map((field, index) =>
        column.display({
          id: field.key,
          header: () => fieldLabel(collection, field),
          cell: ({ row }) => (
            <CellEditor
              collection={collection}
              field={field}
              record={row.original}
              primary={index === 0}
              onOpen={() => props.onOpen(row.original)}
              onSave={(changes) => props.onSave(row.original, changes)}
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
                  <Badge variant="error"><DateText value={String(row.original.data[field.key])} /></Badge>
                ) : field.type === 'relation' ? (
                  <RelationChips field={field} value={row.original.data[field.key] ?? null} />
                ) : undefined
              }
            />
          ),
        })
      ),
    ]),
    // The editor reads the latest callbacks through props on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [collection, t, fieldLabel, tags, tasks, today, props.onOpen, props.onSave, props.onTag]
  );

  const table = useTable({
    features,
    columns,
    data: records,
    getRowId: (record) => record.id,
    state: { rowSelection: selection },
    onRowSelectionChange: (updater) =>
      props.onSelectionChange(typeof updater === 'function' ? updater(selection) : updater),
  });

  const { rowsById } = table.getRowModel();
  const headers = table.getHeaderGroups()[0]?.headers ?? [];

  return (
    <VirtualTable fill={props.fill} rows={records} groups={props.groups} onToggle={props.onToggleGroup} columns={headers.length} label={props.label} head={
      <tr>
        {headers.map((header) => {
          if (header.id === 'select') return <th key={header.id} scope="col" className="list-pinned h-10 w-10 min-w-10 border-b px-3 text-left align-middle"><table.FlexRender header={header} /></th>;
          const sorted = sort === header.id ? 'ascending' : sort === `-${header.id}` ? 'descending' : undefined;
          const Icon = sorted === 'ascending' ? ArrowUp : sorted ? ArrowDown : ArrowUpDown;
          return (
            <th key={header.id} scope="col" aria-sort={sorted} className={cn('h-10 whitespace-nowrap border-b px-3 text-left align-middle font-medium text-muted-foreground', header.id === primary && 'list-pinned list-pinned-title')}>
              <button
                type="button"
                className="group/sort inline-flex items-center gap-1 rounded-sm hover:text-foreground"
                onClick={() => props.onSort(sorted === 'ascending' ? `-${header.id}` : sorted ? undefined : header.id)}
              >
                <table.FlexRender header={header} />
                <Icon className={cn('size-3.5', !sorted && 'opacity-0 group-hover/sort:opacity-60 group-focus-visible/sort:opacity-60')} aria-hidden="true" />
              </button>
            </th>
          );
        })}
      </tr>
    }>
      {(record, height) => {
        const row = rowsById[record.id];
        return row && (
          <tr
            key={row.id}
            data-record-row={row.id}
            data-state={row.getIsSelected() ? 'selected' : undefined}
            data-row={activeId === row.id ? 'open' : highlighted.has(row.id) ? 'new' : row.getIsSelected() ? 'selected' : ''}
            aria-selected={row.getIsSelected()}
            className={cn(height, 'group')}
          >
            {row.getAllCells().map((cell) => (
              <td key={cell.id} className={cn('max-w-[16rem] 2xl:max-w-[28rem] border-b px-3 py-1 align-middle',
                (cell.column.id === 'select' || cell.column.id === primary) && 'list-pinned', cell.column.id === primary && 'list-pinned-title max-sm:max-w-[10rem]', cell.column.id === primary && INDENT[Math.min(props.depths?.get(row.id) ?? 0, INDENT.length - 1)])}>
                {cell.column.id === primary ? (
                  <div className="flex min-w-0 items-center gap-2">
                    <div className="min-w-0 flex-1"><table.FlexRender cell={cell} /></div>
                    {row.original.synthetic && <Badge variant="outline" className="shrink-0 px-1.5 py-0 text-muted-foreground text-xs">
                      {t('populate.synthetic')}
                    </Badge>}
                    <RowMenuButton id={row.id} title={String(row.original.data[primary] ?? '')} />
                  </div>
                ) : <table.FlexRender cell={cell} />}
              </td>
            ))}
          </tr>
        );
      }}
    </VirtualTable>
  );
}
