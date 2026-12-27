/** Why the file behind a record cannot be read at its place now. */
export type SourceTrouble = 'mind_missing' | 'mind_no_access' | 'data_size' | 'data_file_invalid' | 'mind_zip_locked' | 'mind_no_answer';

/** The file in a connected folder or zip that a record was made from. Its place stays in the service; the page never gets or gives a path to open. */
export interface SourceFile {
  name: string;
  bytes: number;
  /** The folder or zip it is in. */
  source: string;
  /** Finder can show it. */
  finder?: true;
  /** It is not the same any more as when Lumen read it. */
  changed?: boolean;
  /** Absent when it can be read. */
  trouble?: SourceTrouble;
}
