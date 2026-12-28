/** The screen Deployments: what it may ask for, and all that it ever gets. */

export const DEPLOYMENT_STATUSES = [
  'queued',
  'building',
  'staged',
  'ready',
  'error',
  'rolled_back',
  'canceled',
  'superseded',
  'unknown',
] as const;
export type DeploymentStatus = (typeof DEPLOYMENT_STATUSES)[number];

export const DEPLOYMENT_PLACES = ['production', 'staging'] as const;
export type DeploymentPlace = (typeof DEPLOYMENT_PLACES)[number];

/** The page names no address and never sees where the next page begins. */
export type DeploymentsAsk = {
  go: 'first' | 'next' | 'back';
  status: DeploymentStatus | null;
  place: DeploymentPlace | null;
};

export type Deployment = {
  app: string;
  place: DeploymentPlace;
  status: DeploymentStatus;
  /** It is what people get right now. */
  current: boolean;
  createdAt: number;
  finishedAt: number | null;
  durationMs: number | null;
  confirmedLiveAt: number | null;
  /** The first line of the commit. Null if there is none to show. */
  title: string | null;
  /** The line looked like it holds a key, so nobody sees it. */
  isHidden: boolean;
  author: string | null;
};

export type Deployments = {
  rows: readonly Deployment[];
  matched: number;
  hasNext: boolean;
  hasBack: boolean;
  /** A source did not answer, or the server could not look again. */
  isIncomplete: boolean;
};
