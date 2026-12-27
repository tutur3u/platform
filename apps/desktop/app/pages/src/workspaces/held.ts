/** Work an update would cut short, or that is kept in memory only. The page adds what only it knows. */
export type HeldBy = 'dictation' | 'answering' | 'filling' | 'drafts' | 'advice' | 'reading' | 'connecting' | 'download';
export interface Held {
  why: HeldBy;
  /** For My profile: whether it is about an organization. */
  organization?: boolean;
  /** The project it belongs to, or null for the first one. */
  project: string | null;
}
export type HeldHere = Omit<Held, 'project'>;
