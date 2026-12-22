export type Item = { id: string; title: string; collectionId: string; revision: number; synthetic: boolean };
export type Source = Item & { fields: Record<string,string> };
export type Fact = { kind: 'mention'|'shared'|'title'|'neighbor'|'duplicate'|'changed'|'isolated'|'missing'; value: string };
export type Finding = {
  kind: 'connect'|'duplicate'|'gap'|'verify';
  left: Item;
  right?: Item;
  strong: boolean;
  evidence: Fact[];
  link?: { id: string; revision: number; label: string };
};
export type Input = {
  records: Source[];
  links: {source:string; target:string; direct?:Finding['link']}[];
  removed: {source:string; target:string}[];
};
export type Suggestion = Finding & { key: string };
export type Report = { items: Suggestion[]; scanned: number; truncated: boolean };

export type Comparison = {
  key: string;
  fields: { key: string; name: string; left: string; right: string; canCopy: boolean }[];
};
export type Decision = 'apply'|'dismiss'|'undo'|'restore'|'consolidate';
export type Change = { action: Decision; keys: string[]; copy?: string[]; keep?: 'left'|'right' };
export type Receipt = { changed: number; undo?: Change };
