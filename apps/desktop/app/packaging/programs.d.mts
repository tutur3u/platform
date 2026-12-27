export interface Program {
  kind: 'package' | 'engine' | 'part';
  /** For a part, the folder with the texts of its licences. */
  path: string;
  /** Its line in the list of licences. */
  line: string;
}
export const LEFT_OUT: readonly string[];
export function programsIn(app: string): Program[];
