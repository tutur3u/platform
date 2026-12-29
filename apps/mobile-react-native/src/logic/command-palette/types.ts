// Matches apps/mobile/lib/features/command_palette/palette_entry.dart, palette_cubit.dart, and palette_repository.dart

export type PaletteGroup =
  | 'recent'
  | 'destinations'
  | 'apps'
  | 'actions'
  | 'search';

export type PaletteAction =
  | 'newChat'
  | 'newTask'
  | 'toggleTheme'
  | 'switchWorkspace'
  | 'shortcuts';

export type PaletteRecordKind = 'task' | 'note';

export type PaletteSearchStatus = 'idle' | 'loading' | 'ready' | 'failed';

export type PaletteMatchScore = 0 | 1 | 2 | 3;

export type PaletteEntry =
  | {
      readonly id: string;
      readonly label: string;
      readonly group: PaletteGroup;
      readonly route: string;
      readonly action?: undefined;
      readonly appId?: string | null;
      readonly recordKind?: PaletteRecordKind | null;
      readonly shortcut?: string | null;
    }
  | {
      readonly id: string;
      readonly label: string;
      readonly group: PaletteGroup;
      readonly route?: undefined;
      readonly action: PaletteAction;
      readonly appId?: string | null;
      readonly recordKind?: PaletteRecordKind | null;
      readonly shortcut?: string | null;
    };

export interface PaletteRecord {
  readonly id: string;
  readonly title: string;
  readonly searchableBody: string;
  readonly route: string;
  readonly kind: PaletteRecordKind;
}

export interface PaletteSearchResult {
  readonly records: readonly PaletteRecord[];
  readonly failed: boolean;
}
