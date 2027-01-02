import type { Channel } from './news/entries.ts';
import type { Stay } from './update-stays.ts';

export type { Channel } from './news/entries.ts';

/** When a new version that is ready takes the place of this one. */
export const UPDATE_TIMES = ['idle', 'ask', 'quit'] as const;
export type UpdateWhen = (typeof UPDATE_TIMES)[number];
export type UpdateChoice = { auto: boolean; when: UpdateWhen };

/** Bytes. Null: nobody knows how many there will be. */
export type UpdateProgress = { done: number; total: number | null };
export type UpdateStep = 'check' | 'download' | 'prepare' | 'install';
export type UpdateFault =
  /** The server was not reached. */
  | 'offline'
  /** It answered with an error, or with something that can't be read. */
  | 'server'
  /** This Mac or account may not update now. */
  | 'blocked'
  /** The signature, the hash or the version did not match. */
  | 'refused'
  /** This version was put in place here once, and did not start as it should. */
  | 'skipped'
  /** macOS asked for an administrator, and nobody agreed. */
  | 'declined'
  /** The disk is too full. */
  | 'space'
  | 'unknown';

/** What the updater is doing, and how it was asked to work. */
export type UpdateNews = {
  is:
    | 'idle'
    | 'checking'
    /** Only after a valid answer. A fault is never this one. */
    | 'none'
    /** The last offer is ours, but its time is over. Nobody knows of a newer one. */
    | 'unoffered'
    | 'loading'
    /** Known, but neither loaded nor checked by macOS. */
    | 'available'
    /** Loaded. It is being verified and unpacked, also after a new start. */
    | 'preparing'
    /** Loaded and verified. Only this one can be installed. */
    | 'ready'
    | 'installing'
    | 'failed';
  /** The version or build that runs now. */
  current: string | null;
  /** The new version, from when it is known until it runs. */
  available: string | null;
  /** Only while it is loading. */
  progress: UpdateProgress | null;
  /** Ready, but it couldn't restart for it: the next quit tries again. */
  putOff?: boolean;
  /**
   * The bytes of the whole download, from an updater that knows them but can't
   * tell how far it is. Only while it loads, and beside no `progress`.
   */
  size?: number | null;
  /** When the last offer ended, in milliseconds. Only while `is` says "unoffered". */
  offerEndedAt?: number;
  /** What did not work, and why. Both only while `is` says "failed". */
  failed: UpdateStep | null;
  why: UpdateFault | null;
  /** Whether `retry` can help. */
  canRetry: boolean;
  /** The last check that got an answer, in milliseconds. A fault leaves it. */
  checkedAt: number | null;
  auto: boolean;
  /** Null: an older choice that is none of these. It stays until somebody chooses. */
  when: UpdateWhen | null;
  /** What this app can really do. */
  modes: readonly UpdateWhen[];
  /** Null where no Mac has to be enrolled. */
  enrollment: 'enrolled' | 'needed' | 'unknown' | null;
};

/** One way to update the app. Settings and the menu reach it through the store. */
export type UpdateDriver = {
  read(): UpdateNews;
  /** Throws if it could not be saved, and then nothing has changed. */
  prefer(choice: UpdateChoice): void;
  /** Joins a check that is on its way, also one by the clock. */
  check(): void;
  /** Goes on at the step that failed, with all its checks. */
  retry(): void;
  /** The person wants this version. Only for a driver that asks first. */
  accept?(version: string): void;
  /** Leaves out only the wait and the question. True once it goes ahead. */
  install(): Promise<boolean>;
  /** Only the menu offers it. */
  enroll?(): void;
};

export type PrivateChannel = Extract<Channel, 'canary' | 'dev'>;
/** Opens another of our signed apps beside this one, with data of its own. */
export type ChannelDriver = {
  /** Only what the server allows this person now. Otherwise empty. */
  allowed(): readonly PrivateChannel[];
  /** Only those whose signed file is surely there. */
  ready(): readonly Channel[];
  /** Asks the server again. */
  refresh(): Promise<void>;
  /**
   * Asks the person once, then loads, verifies and opens it. False: they said
   * no. It throws if it did not work.
   */
  open(to: Channel): Promise<boolean>;
};

export type ChannelNews = {
  current: Channel;
  choices: readonly Channel[];
  /** Those of the choices that have a file to open. */
  ready: readonly Channel[];
  /** False while this app can't open another one. */
  canOpen: boolean;
  opening: Channel | null;
};

/** Whether somebody may choose it now. The app that runs is always chosen. */
export const isOpenable = (channels: ChannelNews, one: Channel): boolean =>
  one === channels.current ||
  (channels.canOpen && channels.ready.includes(one));

/** What Settings shows. Null: updates are installed by hand. */
export type UpdateSettings = {
  update: UpdateNews | null;
  /** The new version waits for a yes. */
  canAccept?: boolean;
  /** Why the restart that was just asked for did not go ahead. */
  stayed?: Stay | null;
  channels: ChannelNews;
};
