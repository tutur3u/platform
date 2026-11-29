'use client';

import { SheetFileError } from '@tuturuuu/office-sheets-core/file-csv';
import { Download, FileSpreadsheet, Loader2, Upload } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useRef, useState } from 'react';
import { downloadBytes } from './sheets-file-adapters';
import {
  CSV_BYTE_ORDER_MARK,
  exportWorkbookXlsx,
  exportWorksheetCsv,
  nameImportedWorksheets,
  parseFileWorksheets,
} from './sheets-file-actions';
import { downloadName } from './sheets-file-model';
import type { SheetsFileAction, SheetsFileTransfer } from './sheets-file-types';
import {
  activeWorksheet,
  type SheetsWorkbook,
  type SheetsWorksheet,
  type SheetsWorksheetBounds,
} from './workbook-model';

const XLSX_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export interface SheetsFileMenuProps extends SheetsFileTransfer {
  /** Current workbook with any pending cell edit stored. */
  readonly snapshot: () => SheetsWorkbook;
  /** Adds imported sheets atomically. Absent when the viewer cannot edit. */
  readonly onImport?: (sheets: readonly SheetsWorksheet[]) => void;
  readonly createSheetId: () => string;
  readonly newSheetName: (position: number) => string;
  readonly newSheetBounds?: SheetsWorksheetBounds;
}

type MenuState =
  | { readonly status: 'idle' }
  | { readonly status: 'busy'; readonly action: SheetsFileAction };

/**
 * File menu for CSV and XLSX. Every action starts from a
 * user click. Export works read-only; import is offered only with `onImport`.
 */
export function SheetsFileMenu(props: SheetsFileMenuProps) {
  const { labels, limits, onImport } = props;
  const [state, setState] = useState<MenuState>({ status: 'idle' });
  const [menuOpen, setMenuOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  }, [props]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const fail = (error: unknown) => {
    const code = error instanceof SheetFileError ? error.code : 'unknown';
    toast.error(labels.errors[code] ?? labels.errors.unknown);
  };

  const run = async (action: SheetsFileAction, work: () => Promise<void>) => {
    if (state.status === 'busy') return;
    setMenuOpen(false);
    setState({ status: 'busy', action });
    try {
      await work();
    } catch (error) {
      if (mounted.current) fail(error);
    } finally {
      if (mounted.current) setState({ status: 'idle' });
    }
  };

  const stem = (workbook: SheetsWorkbook) =>
    props.fileName ?? activeWorksheet(workbook).name;

  const exportCsvFile = () =>
    run('export-csv', async () => {
      const workbook = props.snapshot();
      const text = exportWorksheetCsv(
        activeWorksheet(workbook),
        props.newSheetName,
        limits
      );
      downloadBytes(
        CSV_BYTE_ORDER_MARK + text,
        downloadName(stem(workbook), 'csv'),
        'text/csv;charset=utf-8'
      );
    });

  const exportXlsxFile = () =>
    run('export-xlsx', async () => {
      const workbook = props.snapshot();
      const bytes = await exportWorkbookXlsx(
        workbook,
        props.newSheetName,
        limits
      );
      downloadBytes(bytes, downloadName(stem(workbook), 'xlsx'), XLSX_TYPE);
    });

  const importFile = (file: File) =>
    run('import-file', async () => {
      const parsed = await parseFileWorksheets(file, {
        createSheetId: props.createSheetId,
        fallbackName: props.newSheetName(1),
        bounds: props.newSheetBounds,
        limits,
      });
      if (!mounted.current) return;
      const current = latest.current;
      current.onImport?.(
        nameImportedWorksheets(
          current.snapshot(),
          parsed,
          current.newSheetName,
          limits
        )
      );
    });

  const busy = state.status === 'busy';
  const Icon = busy ? Loader2 : FileSpreadsheet;

  return (
    <>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            aria-busy={busy}
          >
            <Icon
              className={busy ? 'size-4 animate-spin' : 'size-4'}
              aria-hidden
            />
            {busy ? labels.working : labels.menu}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {onImport ? (
            <>
              <DropdownMenuItem
                onSelect={() => {
                  setMenuOpen(false);
                  inputRef.current?.click();
                }}
              >
                <Upload className="size-4" aria-hidden />
                {labels.importFile}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          ) : null}
          <DropdownMenuItem onSelect={() => void exportCsvFile()}>
            <Download className="size-4" aria-hidden />
            {labels.exportCsv}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void exportXlsxFile()}>
            <Download className="size-4" aria-hidden />
            {labels.exportXlsx}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {onImport ? (
        <input
          ref={inputRef}
          type="file"
          accept=".csv,.xlsx,text/csv"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            // Clearing lets the same file be chosen again.
            event.currentTarget.value = '';
            if (file) void importFile(file);
          }}
        />
      ) : null}
    </>
  );
}
