/** Every call of the page Vision Board, as it is named between page and app. */
export const VISION_CALLS = [
  'vision.state',
  'vision.boards',
  'vision.find',
  'vision.trash',
  'vision.read',
  'vision.add',
  'vision.changeSeen',
  'vision.remove',
  'vision.bringBack',
  'vision.erase',
  'vision.photos',
  'vision.addPhoto',
  'vision.convertPhoto',
  'vision.goBack',
  'vision.startNew',
] as const;

/** An earlier state that the boards can go back to. */
export type VisionEarlier = {
  from: 'copy' | 'aside';
  number: number;
  /** When a board in it was last changed. */
  changed: number | null;
  /** How many boards it has. */
  entries: number;
};
export type VisionTrouble =
  | 'key-refused'
  | 'key-damaged'
  | 'key-foreign'
  | 'too-new'
  | 'unchecked'
  | 'gone'
  | 'damaged';
export type VisionState =
  | { is: 'ready' }
  /** This run of the app may not open anything that is kept here. */
  | { is: 'closed' }
  | {
      is: VisionTrouble;
      earlier: VisionEarlier[];
      /** Empty boards may take their place. The files stay. */
      mayStartNew: boolean;
    };

export type VisionRow = {
  id: string;
  title: string;
  line: string;
  changed_at: number;
  deleted_at: number | null;
};
/** How many photos one call may ask for. */
export const PHOTOS_AT_ONCE = 6;
