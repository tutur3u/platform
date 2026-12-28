import type { AppId } from './apps/list.ts';
import type { Channel } from './news/entries.ts';

/** What the updater is doing. Null where updates are installed by hand. */
export type UpdateNow = {
  is: 'idle' | 'checking' | 'none' | 'loading' | 'ready' | 'failed';
  /** When it last heard an answer, in milliseconds. */
  at: number | null;
};

/** What "About" shows. What the app doesn't know is null, never a guess. */
export type AppFacts = {
  name: string;
  version: string | null;
  channel: Channel;
  build: number | null;
  commit: string | null;
  /** An ISO time in UTC. */
  time: string | null;
  /** Accepted from older clients only. Never display a separate engine release. */
  engine?: string | null;
  system: string | null;
  runtime: {
    electron: string | null;
    chrome: string | null;
    chromium: string | null;
    node: string | null;
    v8: string | null;
  };
  updates: UpdateNow | null;
  /** Lumen's own screens can be opened here. */
  hasLumen: boolean;
  /** Its engine is here, so Chat and its data are on this Mac. */
  hasEngine: boolean;
  /** The engine is already running. A bundled engine alone does not imply this. */
  engineRunning?: boolean;
  /** AI models and keys has its page here, and the engine that it asks. */
  models: boolean;
  /** Null until it is known. Who it is stays out of it. */
  signedIn: boolean | null;
  /** The bar opens what is on this Mac, with an account too. */
  isHere: boolean;
  /** The apps that open here and not on the website. */
  apps: readonly AppId[];
};

/** The pages of Lumen's own settings, in its order. */
export const LUMEN_PAGES = [
  ...(['general', 'appearance', 'profile', 'conversation', 'memory'] as const),
  ...(['autopilot', 'models', 'retrieval', 'skills', 'projects'] as const),
  ...(['datasets', 'data', 'insights', 'logs', 'guide', 'about'] as const),
] as const;
export type LumenPage = (typeof LUMEN_PAGES)[number];

/** Where a click in Settings may lead, by name and never by address. */
export type SettingsWay =
  | { to: 'apps' }
  | { to: 'sign-in' }
  | { to: 'app'; app: AppId }
  | { to: 'lumen'; page: LumenPage };
