'use client';

import { createContext, useContext } from 'react';
import { useMeetCallUx } from '../prejoin/use-meet-call-ux';
import type { SizeClass } from './layout-geometry';

/** What an activity can learn about the pane it renders in. */
export interface ActivityPaneValue {
  activityId: string;
  title: string;
  /** On screen now. Heavy editors pause their own work while this is false. */
  active: boolean;
  /** The pane and tab are showing, even when the pane is too small to use. */
  visible: boolean;
  /** Container-query tier of the pane's own width. */
  sizeClass: SizeClass;
  /** The pane is short: activities fold secondary controls to keep content. */
  short: boolean;
  maximized: boolean;
  /** The pane header's slot for this activity's status and actions. */
  headerSlot: HTMLElement | null;
  /** Names what is open, such as a board, in the pane's title row. */
  setHeaderTitle?: (title: string | null) => void;
  /** Tells the pane whether closing this activity would lose edits. */
  setUnsaved?: (unsaved: boolean) => void;
  toggleMaximize: () => void;
  close: () => void;
}

export const ActivityPaneContext = createContext<ActivityPaneValue | null>(
  null
);

/** The enclosing pane, or null when an activity renders outside the layout. */
export const useActivityPane = () => useContext(ActivityPaneContext);

/**
 * Whether the activity is on screen. A hidden tab or pane keeps its editor
 * mounted, so collaboration state survives; it only stops redrawing.
 */
export const useActivityActive = () => useActivityPane()?.active ?? true;

/** Portals escape the pane's inert subtree and need the visibility gate too. */
export function useActivityModalOpen(open: boolean) {
  const enabled = useMeetCallUx();
  const pane = useActivityPane();
  return open && (!enabled || (pane?.visible ?? true));
}
