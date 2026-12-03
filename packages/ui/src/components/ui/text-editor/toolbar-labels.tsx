'use client';

import { createContext, type ReactNode, useContext } from 'react';
import { TOOLBAR_LABELS } from './toolbar-config';

export type ToolbarLabelKey = keyof typeof TOOLBAR_LABELS;
export type ToolbarLabels = Partial<Record<ToolbarLabelKey, string>>;

const ToolbarLabelsContext = createContext<ToolbarLabels>({});

/**
 * Localized names for formatting controls. Apps provide their own bundle's
 * strings; any key left out keeps the English default.
 */
export function ToolbarLabelsProvider({
  labels,
  children,
}: {
  labels: ToolbarLabels;
  children: ReactNode;
}) {
  return (
    <ToolbarLabelsContext.Provider value={labels}>
      {children}
    </ToolbarLabelsContext.Provider>
  );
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
