/** One screen or window that can be shared, as the panel shows it. */
export type SharePicture = {
  id: string;
  /** `elsewhere`: a window of another desktop, or an app in full screen. */
  kind: 'screen' | 'window' | 'elsewhere';
  name: string;
  /** Of the app that the window belongs to. Empty: there is none. */
  icon: string;
  /** Empty: macOS gave none. */
  picture: string;
};

/** What the page needs once its share has started. */
export type ShareStart = ShareSwitches & {
  /** The sound can be turned on while sharing. */
  offersSound: boolean;
  /** The words of the floating window. */
  words: Record<
    | 'now'
    | 'stop'
    | 'you'
    | 'preview'
    | 'larger'
    | 'smaller'
    | 'soundOn'
    | 'soundOff',
    string
  >;
  /** The names of Meet's own buttons. */
  buttons: {
    microphone: string[];
    camera: string[];
    share: string[];
    stop: string[];
  };
};

/** What the person can turn on and off while sharing. */
export type ShareSwitches = { sound: boolean; motion: boolean };

export const SHARE_ACTS = [
  'microphone',
  'camera',
  'sound',
  'motion',
  'change',
  'stop',
] as const;
export type ShareAct = (typeof SHARE_ACTS)[number];

/** Meet's own microphone and camera buttons. Null: they are not there. */
export type MeetState = {
  microphone: { isOff: boolean } | null;
  camera: { isOff: boolean } | null;
  /** Meet's share button is there, so something else can be shared. */
  canChange: boolean;
};

/** All that the toolbar draws. */
export type ToolbarState = MeetState & ShareSwitches & { offersSound: boolean };
