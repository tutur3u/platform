/**
 * The screens for people who work at Tuturuuu. They only show what our server
 * answers for this account, and the server decides that for each request again.
 * What stands here is no protection: the names are public.
 */
export const TEAM_SCREENS = ['deployments'] as const;
export type TeamScreenId = (typeof TEAM_SCREENS)[number];

export const isTeamScreen = (value: unknown): value is TeamScreenId =>
  TEAM_SCREENS.some((one) => one === value);

/**
 * Only Canary has them: its build turns this on. The public app needs a review
 * first, and a test fails if this is on in the source.
 */
export const TEAM_HERE: boolean = false;

/**
 * What a screen gets. `no`: this account has no access. `later`: nobody could
 * say, so there is nothing to see now. Neither brings any of the data.
 */
export type TeamAnswer<Shown> =
  | { state: 'shown'; value: Shown }
  | { state: 'no' }
  | { state: 'later' };

/** What the switch in Settings shows. */
export type TeamSwitch = {
  /** Without an account there is nothing to turn on. */
  signedIn: boolean;
  on: boolean;
  said: 'no' | 'later' | null;
};
