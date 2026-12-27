import type { ComponentType } from 'react';
import type { TeamScreenId } from '../../../../../src/shared/team/screens';

/** A screen draws what it gets, and tells the frame when the server says no. */
export type TeamScreenProps = { onNo: () => void };

/** The page of each screen. Nothing of it is loaded before it is opened. */
export const SCREEN_PAGES: Readonly<
  Record<TeamScreenId, () => Promise<ComponentType<TeamScreenProps>>>
> = {
  deployments: () => import('./deployments').then((it) => it.DeploymentsScreen),
};
