export type OfficeKind = 'sheet' | 'slides';

export type OfficeSort = 'edited' | 'title';

export type OfficeDateGroup = 'today' | 'yesterday' | 'week' | 'earlier';

export interface OfficeItemSummary {
  id: string;
  kind: OfficeKind;
  title: string;
  updatedAtLabel: string;
  dateGroup: OfficeDateGroup;
  /** Additional fields preserved verbatim on rename/save. */
  extraFields?: Readonly<Record<string, unknown>>;
}

export interface OfficeCreatePayload {
  kind: OfficeKind;
  title: string;
}

export interface OfficeRenamePayload {
  id: string;
  title: string;
  extraFields?: Readonly<Record<string, unknown>>;
}

export type OfficeSheetCellKind = 'text' | 'number' | 'error' | 'unsupported';

export interface OfficeSheetCell {
  address: string;
  displayText: string;
  kind: OfficeSheetCellKind;
  rawSource: string;
}

export interface OfficeSheetTab {
  id: string;
  name: string;
  columns: readonly string[];
  rowNumbers: readonly number[];
  cells: Readonly<Record<string, OfficeSheetCell>>;
}

export interface OfficeSheetWorkbook {
  id: string;
  title: string;
  supported: boolean;
  sheets: readonly OfficeSheetTab[];
  activeSheetId?: string | null;
}

export interface OfficeSlideItem {
  index: number;
  heading: string;
  bodyText: string;
  speakerNotes?: string | null;
}

export interface OfficeSlidesDeck {
  id: string;
  title: string;
  supported: boolean;
  slides: readonly OfficeSlideItem[];
}
