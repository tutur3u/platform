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
}

export interface NoteDraft {
  id?: string;
  title: string;
  body: string;
}
