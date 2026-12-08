import type { MeetActivityInstanceCommand } from '@tuturuuu/internal-api/meet-call';
import type { ComponentType } from 'react';
import { calendarAdapter } from './adapters/calendar';
import { docsAdapter } from './adapters/docs';
import { sheetsAdapter } from './adapters/sheets';
import { slidesAdapter } from './adapters/slides';
import { tasksAdapter } from './adapters/tasks';
import { WORKSPACE_ITEM_DOCS_ENABLED } from './constants';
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

/** Every adapter in tab order, including apps that are held. */
const registeredAdapters: readonly WorkspaceItemAdapter[] = [
  docsAdapter,
  sheetsAdapter,
  slidesAdapter,
  tasksAdapter,
  calendarAdapter,
];

/** The adapters the picker may offer: Docs only while its switch is on. */
export function enabledWorkspaceItemAdapters(
  adapters: readonly WorkspaceItemAdapter[],
  docsEnabled: boolean = WORKSPACE_ITEM_DOCS_ENABLED
) {
  return adapters.filter((adapter) => adapter.app !== 'docs' || docsEnabled);
}

/**
 * The picker's apps in tab order. The picker also hides an app's tab while
 * the route answers it with `workspace_item_unavailable` (the app is off for
 * the meeting's workspace).
 */
export const workspaceItemAdapters: readonly WorkspaceItemAdapter[] =
  enabledWorkspaceItemAdapters(registeredAdapters);

/** Any registered adapter by app, held or not, for labels and icons. */
export function findWorkspaceItemAdapter(app: string | null | undefined) {
  return registeredAdapters.find((adapter) => adapter.app === app) ?? null;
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
