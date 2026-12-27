/** What a person tagged for a question: IDs only, never a name or a text. The server looks everything up itself. */
export type ChatTag =
  | { type: 'record'; id: string; field?: string }
  | { type: 'dataset'; id: string }
  | { type: 'chat'; id: string };
