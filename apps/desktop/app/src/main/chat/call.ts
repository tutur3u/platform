import type { EngineNow, Page } from '../pages/bridge.ts';
import type { Request } from './engine.ts';

/** One call of one page. */
export type Call = {
  page: Page;
  /** Who was signed in when it came. */
  actor: string | undefined;
  accounts: number;
  engine: EngineNow;
  project: string;
  /** Throws once the page, the engine or the lock isn't what it was. */
  still(): void;
  /** Something may have reached the engine that changes a thing. */
  sent: boolean;
  /** Only the page heard the press. A yes from before is not enough then. */
  isReported: boolean;
  signal(): AbortSignal;
};

/** Reads something of the engine, at most `takes` bytes. */
export type Get = (call: Call, path: string, takes: number) => Promise<unknown>;
/** Asks the engine to change something, after the app's own files were looked at. */
export type Change = (
  call: Call,
  request: Request,
  sends?: number,
  signal?: AbortSignal
) => Promise<unknown>;
