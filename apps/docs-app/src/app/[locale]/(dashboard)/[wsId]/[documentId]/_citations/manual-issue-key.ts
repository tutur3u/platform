const ISSUE_KEYS = [
  'title',
  'contributors',
  'date',
  'containerTitle',
  'publisher',
  'publisherPlace',
  'pages',
  'doi',
  'isbn',
  'url',
  'accessed',
  'modelName',
] as const;
type IssueKey = (typeof ISSUE_KEYS)[number] | 'other';

/** Fields with their own translated label; anything else reads as "other details". */
export function issueKey(name: string): IssueKey {
  return (ISSUE_KEYS as readonly string[]).includes(name)
    ? (name as IssueKey)
    : 'other';
}
