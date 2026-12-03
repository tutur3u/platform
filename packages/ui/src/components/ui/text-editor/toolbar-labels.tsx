'use client';

import { createContext, type ReactNode, useContext } from 'react';
import { TOOLBAR_LABELS } from './toolbar-config';

export type ToolbarLabelKey = keyof typeof TOOLBAR_LABELS;
export type ToolbarLabels = Partial<Record<ToolbarLabelKey, string>>;

const ToolbarLabelsContext = createContext<ToolbarLabels>({});
const SlashCommandsContext = createContext(false);

/**
 * Localized names for formatting controls and the slash menu. Apps provide their own bundle's
 * strings; any key left out keeps the English default.
 */
export function ToolbarLabelsProvider({
  labels,
  slashCommands = false,
  children,
}: {
  labels: ToolbarLabels;
  /** Opens a block menu when "/" is typed in editors below. */
  slashCommands?: boolean;
  children: ReactNode;
}) {
  return (
    <ToolbarLabelsContext.Provider value={labels}>
      <SlashCommandsContext.Provider value={slashCommands}>
        {children}
      </SlashCommandsContext.Provider>
    </ToolbarLabelsContext.Provider>
  );
}

export function useSlashCommandsEnabled() {
  return useContext(SlashCommandsContext);
}

export function useToolbarLabel() {
  const labels = useContext(ToolbarLabelsContext);
  return (id: string) =>
    labels[id as ToolbarLabelKey] ??
    (TOOLBAR_LABELS as Record<string, string>)[id] ??
    id;
}

/** Builds labels from a translator keyed by snake_case ids (`heading_1`). */
export function toolbarLabelsFrom(translate: (key: string) => string) {
  return Object.fromEntries(
    Object.keys(TOOLBAR_LABELS).map((id) => [
      id,
      translate(id.replaceAll('-', '_')),
    ])
  ) as ToolbarLabels;
}
