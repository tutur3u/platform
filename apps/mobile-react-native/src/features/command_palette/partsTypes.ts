import type { Locale } from '../../l10n';
import type { ScreenStatus } from '../../ui';

export type PaletteShortcutId =
  | 'palette'
  | 'home'
  | 'apps'
  | 'mira'
  | 'notifications'
  | 'profile'
  | 'settings'
  | 'help'
  | 'newItem';

export type ShortcutPlatform = 'macos' | 'other';

export const PALETTE_SHORTCUT_ORDER: readonly PaletteShortcutId[] = [
  'palette',
  'home',
  'apps',
  'mira',
  'notifications',
  'profile',
  'settings',
  'help',
  'newItem',
];

export interface PaletteShortcutSpec {
  readonly id: PaletteShortcutId;
  readonly keyLabel: string;
  readonly leavesCurrentPage: boolean;
  readonly navigates: boolean;
}

export const PALETTE_SHORTCUT_SPECS: Readonly<
  Record<PaletteShortcutId, PaletteShortcutSpec>
> = {
  palette: {
    id: 'palette',
    keyLabel: 'K',
    leavesCurrentPage: false,
    navigates: true,
  },
  home: {
    id: 'home',
    keyLabel: '1',
    leavesCurrentPage: true,
    navigates: true,
  },
  apps: {
    id: 'apps',
    keyLabel: '2',
    leavesCurrentPage: true,
    navigates: true,
  },
  mira: {
    id: 'mira',
    keyLabel: '3',
    leavesCurrentPage: true,
    navigates: true,
  },
  notifications: {
    id: 'notifications',
    keyLabel: '4',
    leavesCurrentPage: true,
    navigates: true,
  },
  profile: {
    id: 'profile',
    keyLabel: '5',
    leavesCurrentPage: true,
    navigates: true,
  },
  settings: {
    id: 'settings',
    keyLabel: ',',
    leavesCurrentPage: true,
    navigates: true,
  },
  help: {
    id: 'help',
    keyLabel: '/',
    leavesCurrentPage: false,
    navigates: false,
  },
  newItem: {
    id: 'newItem',
    keyLabel: 'N',
    leavesCurrentPage: true,
    navigates: true,
  },
};

export interface PaletteShortcutHelpSheetProps {
  /** Account + workspace key; changing it closes an open sheet to match PaletteHost scope fences. */
  scopeKey: string;
  visible: boolean;
  status?: ScreenStatus;
  offline?: boolean;
  errorDescription?: string;
  locale?: Locale;
  /** Platform keyboard hint style (`⌘K` on macOS vs `Ctrl+K` elsewhere). */
  platform?: ShortcutPlatform;
  /** Optional subset of shortcuts to display; defaults to all Flutter PaletteShortcut values. */
  shortcuts?: readonly PaletteShortcutId[];
  onRetry?: () => void;
  onClose: () => void;
}
