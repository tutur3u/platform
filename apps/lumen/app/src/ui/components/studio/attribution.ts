import type { Entry } from '../../../studio/types';

export function attribution(item: Entry) {
  const created = { key: `studio.origin.${item.origin}`, at: item.createdAt } as const;
  if (item.updatedAt === item.createdAt) return [created];
  const edited = { key: `studio.edited.${item.editedBy ?? 'unknown'}`, at: item.updatedAt } as const;
  return [created, edited];
}
