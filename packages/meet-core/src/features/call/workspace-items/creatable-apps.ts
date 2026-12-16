import { FileSpreadsheet, FileText, Presentation } from '@tuturuuu/icons';
import type { ComponentType } from 'react';
import type { WorkspaceItemAdapter } from './adapters';
import type { WorkspaceItemApp } from './types';

/** Apps whose items a runner can create from the call, in card order. */
export type CreatableWorkspaceItemApp = 'docs' | 'slides' | 'sheets';

export interface CreatableWorkspaceItemMeta {
  app: CreatableWorkspaceItemApp;
  icon: ComponentType<{ className?: string }>;
  /** The icon tile's tint, as full static classes. */
  tile: string;
  /** Docs follow workspace permissions, so only Slides and Sheets ask. */
  choosesVisibility: boolean;
}

const CREATABLE: readonly CreatableWorkspaceItemMeta[] = [
  {
    app: 'docs',
    icon: FileText,
    tile: 'bg-dynamic-blue/15 text-dynamic-blue',
    choosesVisibility: false,
  },
  {
    app: 'slides',
    icon: Presentation,
    tile: 'bg-dynamic-orange/15 text-dynamic-orange',
    choosesVisibility: true,
  },
  {
    app: 'sheets',
    icon: FileSpreadsheet,
    tile: 'bg-dynamic-green/15 text-dynamic-green',
    choosesVisibility: true,
  },
];

export function isCreatableWorkspaceItemApp(
  app: WorkspaceItemApp | string | null | undefined
): app is CreatableWorkspaceItemApp {
  return app === 'docs' || app === 'slides' || app === 'sheets';
}

export function creatableWorkspaceItemMeta(app: CreatableWorkspaceItemApp) {
  return CREATABLE.find(
    (entry) => entry.app === app
  ) as CreatableWorkspaceItemMeta;
}

/** The creatable apps whose adapters the meeting's workspace offers. */
export function creatableWorkspaceItemApps(
  adapters: readonly WorkspaceItemAdapter[]
) {
  return CREATABLE.filter((entry) =>
    adapters.some((adapter) => adapter.app === entry.app)
  );
}
