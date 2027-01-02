import {
  FormatError,
  type Json,
  optionalString,
  requireDate,
  requireList,
  requireString,
} from './models';

export type ItemNotice = {
  id: string;
  createdAt: Date;
  read: boolean;
  kind: 'report' | 'daily' | 'homework' | 'grade' | 'invoice';
  /** True when the center corrected something it had already shared. */
  updated: boolean;
  childId: string;
  childName: string | null;
  count: number;
  /** Null when the notice covers several items. */
  itemId: string | null;
  title: string | null;
  amount: string | null;
  currency: string | null;
};
export type AnnouncementNotice = {
  id: string;
  createdAt: Date;
  read: boolean;
  kind: 'announcement';
  title: string;
  /** The words without formatting. */
  body: string;
  /** The message has formatting, pictures or videos to ask for. */
  rich: boolean;
};
export type Notice = ItemNotice | AnnouncementNotice;

function requireBoolean(json: Json, key: string): boolean {
  const value = json[key];
  if (typeof value !== 'boolean') throw new FormatError(key);
  return value;
}

function parseNotice(json: Json): Notice | null {
  const common = {
    id: requireString(json, 'id'),
    createdAt: requireDate(json, 'createdAt'),
    read: requireBoolean(json, 'read'),
  };
  const { kind, count } = json;
  if (kind === 'announcement') {
    return {
      ...common,
      kind,
      title: requireString(json, 'title'),
      body: requireString(json, 'body'),
      // Only formatted messages say so.
      rich: json.rich === true,
    };
  }
  // A kind added later must not hide the notices this version knows.
  if (
    kind !== 'report' &&
    kind !== 'daily' &&
    kind !== 'homework' &&
    kind !== 'grade' &&
    kind !== 'invoice'
  ) {
    return null;
  }
  if (typeof count !== 'number') throw new FormatError('count');
  return {
    ...common,
    kind,
    count,
    updated: requireBoolean(json, 'updated'),
    childId: requireString(json, 'childId'),
    childName: optionalString(json, 'childName'),
    itemId: optionalString(json, 'itemId'),
    title: optionalString(json, 'title'),
    amount: optionalString(json, 'amount'),
    currency: optionalString(json, 'currency'),
  };
}

export const parseNotices = (json: Json): Notice[] =>
  requireList(json, 'notices')
    .map(parseNotice)
    .filter((notice) => notice !== null);
