export type NoteAgeBucket =
  | 'today'
  | 'yesterday'
  | 'previous7Days'
  | 'previous30Days'
  | 'older';

export type NoteFolderTab = 'inbox' | 'archive';

export interface NoteSummary {
  id: string;
  title: string;
  preview: string;
  updatedLabel: string;
  ageBucket: NoteAgeBucket;
  archived: boolean;
  /** Encrypted: neither its title nor its text is known. */
  locked?: boolean;
  /** What the search looks through, where the preview is only its start. */
  searchText?: string;
}

export interface NoteDraft {
  id?: string;
  title: string;
  body: string;
}
