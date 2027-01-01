/** Files that go with a question in Chat, as both the page and the app read them. */

/** The engine takes no more with one question. */
export const MOST_FILES = 5;
export const FILE_BYTES = 20 * 1024 * 1024;

/** What the engine says about files, before anything of them is sent. */
export type FilesGo = {
  /** Everybody outside this Mac who gets them. `linked`: a program here that can pass them on. */
  receivers: { label: string; place: 'linked' | 'network' | 'cloud' }[];
  files: {
    picture: boolean;
    part: 'text' | 'saved' | 'name';
    native?: { kind: 'pdf' | 'audio' | 'video'; goes: boolean };
  }[];
  /** Absent when the model can't look at a picture and takes none of them as it is. */
  pictures?: {
    provider: string;
    model: string;
    place: 'device' | 'network' | 'cloud';
  };
  /** A model with a saved key that would take the files this one can't. */
  other?: string;
};

export type Reads = 'whole' | 'words' | 'not';
/** What the model gets of one file: all of it, only its words, or nothing but its name. */
export function readsOf(
  goes: Pick<FilesGo, 'files' | 'pictures'>,
  at: number
): Reads {
  const file = goes.files[at];
  if (!file) return 'not';
  if (file.picture ? goes.pictures : file.native?.goes) return 'whole';
  if (file.part === 'name') return 'not';
  const isMedia =
    file.native?.kind === 'audio' || file.native?.kind === 'video';
  return file.picture || isMedia ? 'words' : 'whole';
}

/** Who gets the files, as one text that can be compared. */
export const receiversOf = ({ receivers }: Pick<FilesGo, 'receivers'>) =>
  [...new Set(receivers.map(({ label, place }) => `${place} ${label}`))].sort();
