/** What signed in, by a fixed name and never by text of its own. */
export type Client = {
  kind: 'browser' | 'app' | 'desktop-app' | 'tool' | 'unknown';
  /** Of the browser or the tool. Empty when it isn't known. */
  name: string;
  system: string;
};
/** An authenticator app that is set up and has been confirmed. */
export type Factor = { name: string; addedAt: string };
export type SignedIn = Client & {
  isCurrent: boolean;
  /** Empty when it isn't known. */
  lastAt: string;
};
