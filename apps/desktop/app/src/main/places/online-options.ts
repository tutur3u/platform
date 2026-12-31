import type { PlaceApp } from './app.ts';
import type { askWebsite, SignIn } from './ask.ts';

/** Whoever is signed in, for one question. Taken anew for the next one. */
export type Who = {
  person: string;
  /** Aborted for good as soon as somebody else is the active one. */
  left: AbortSignal;
  /** Null: there is no sign-in that lasts for the length of a question. */
  signIn(): Promise<SignIn | null>;
};
export type Workspace = {
  id: string;
  name: string;
  /** What an address of the website calls it, such as "personal". */
  word: string;
};
export type OnlineOptions = {
  apps: readonly PlaceApp[];
  /** Null: nobody is signed in, or the sign-in is changing. */
  who(): Who | null;
  /** The sign-in changes for a moment when it is renewed. This waits for it. */
  settled?(): Promise<void>;
  /** A click on "Try again". It may do what nothing does by itself. */
  again?(): void;
  /** The person's own workspaces, as the website names them. */
  workspaces(who: Who): Promise<readonly Workspace[]>;
  /** Waits until the copy of the time before the restart is there, if any. */
  restored?(who: Who): Promise<void>;
  /** The last answers of this person are others now. `isLess`: some must go. */
  kept?(person: string, isLess: boolean): void;
  /** The website has said that this sign-in is over. */
  refused?(person: string): void;
  /** Last membership answer only. This must never start a website request. */
  known?(person: string): readonly Workspace[];
  send: typeof askWebsite;
  /** The word of the workspace that the window has chosen. Null: this Mac. */
  here(): string | null;
  /** Offline mode is on, or comes on. */
  isOffline(): boolean;
  /** Without a yes, this app only reads for this person. */
  maySave(app: string, person: string): boolean;
  /** How long one question took, in milliseconds. Never what was in it. */
  timed?(question: string, signIn: number, answer: number): void;
};
