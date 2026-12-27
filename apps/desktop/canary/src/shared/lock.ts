/** Minutes away until the app locks. 0: as soon as another app is in front. */
export const TIMES = [0, 1, 5, 15, 60] as const;

/** What the page of the settings gets for `appLock`. Null: no lock here. */
export type AppLockSetting = {
  on: boolean;
  after: number;
  hasTouchId: boolean;
};
