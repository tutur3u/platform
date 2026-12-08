import type { MeetActivityInstanceCommand } from '@tuturuuu/internal-api/meet-call';
import type { ComponentType } from 'react';
import { calendarAdapter } from './adapters/calendar';
import { tasksAdapter } from './adapters/tasks';
import {
  WORKSPACE_ITEM_ACTIVITY_KIND,
  type WorkspaceItemApp,
  type WorkspaceItemKind,
  type WorkspaceItemMetadata,
  type WorkspaceItemPickerRow,
} from './types';

/** A pickable item: a listed row and the kind it is shared as. */
export interface WorkspaceItemChoice {
  itemKind: WorkspaceItemKind;
  row: WorkspaceItemPickerRow;
}

export interface WorkspaceItemListQuery {
  meetingId: string;
  q: string;
  cursor?: string | null;
  signal?: AbortSignal;
}

export interface WorkspaceItemListPage {
  /** The meeting's workspace, as the server resolved it. */
  wsId: string;
  choices: WorkspaceItemChoice[];
  nextCursor?: string | null;
}

/** An entry the app offers without a list, such as the calendar agenda. */
export interface WorkspaceItemFixedChoice {
  itemKind: WorkspaceItemKind;
  /** Message key under `meet.call.workspace_items.kinds`. */
  labelKey: WorkspaceItemKind;
}

/**
 * One app the picker offers. Adding an app takes its own file under
 * `adapters/` and one line in `workspaceItemAdapters`.
 */
export interface WorkspaceItemAdapter {
  app: WorkspaceItemApp;
  /** Message key under `meet.call.workspace_items.apps`. */
  labelKey: WorkspaceItemApp;
  icon: ComponentType<{ className?: string }>;
  /** Entries listed before the search results while the search is empty. */
  fixed?: readonly WorkspaceItemFixedChoice[];
  list: (query: WorkspaceItemListQuery) => Promise<WorkspaceItemListPage>;
  toMetadata: (
    choice: WorkspaceItemChoice,
    wsId: string
  ) => WorkspaceItemMetadata;
}

/** The picker's apps in tab order. */
export const workspaceItemAdapters: readonly WorkspaceItemAdapter[] = [
  tasksAdapter,
  calendarAdapter,
];

export function findWorkspaceItemAdapter(app: string | null | undefined) {
  return workspaceItemAdapters.find((adapter) => adapter.app === app) ?? null;
}

const TITLE_LIMIT = 120;

/** The instances route's 'link' command for a chosen item. */
export function workspaceItemLinkCommand(
  adapter: WorkspaceItemAdapter,
  choice: WorkspaceItemChoice,
  wsId: string,
  title: string
): Extract<MeetActivityInstanceCommand, { action: 'link' }> {
  const metadata = adapter.toMetadata(choice, wsId);
  return {
    action: 'link',
    activityKind: WORKSPACE_ITEM_ACTIVITY_KIND,
    title: title.trim().slice(0, TITLE_LIMIT) || metadata.itemKind,
    externalResourceId: `${metadata.app}:${metadata.itemId}`,
    metadata: { ...metadata },
  };
}
