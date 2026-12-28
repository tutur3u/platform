/** The files of one connected folder or zip whose originals Lumen does not hold yet. */
export interface FolderCopy {
  files: number;
  bytes: number;
  /** Free on the disk Lumen is on. Undefined when the system does not say. */
  free?: number;
  /** Enough room for them, with some left for everything else. */
  fits: boolean;
  /** Being copied now, for this source. */
  running?: { done: number; of: number };
  /** Another source is being copied, and this one can follow. */
  busy: boolean;
  /** How the last copy of this source ended since Lumen was opened. */
  ended?: { kept: number; failed: number; why?: 'full' | 'stopped' };
}
