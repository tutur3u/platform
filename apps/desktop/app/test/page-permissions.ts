/** Written out once more, so that a wider list is seen here. */
export const ITEM = ['read', 'add', 'changeSeen', 'remove', 'bringBack'];
export const MAY = {
  docs: { alone: ['docs'], entries: [...ITEM, 'find'], kinds: ['doc'] },
  sheets: { alone: ['sheets'], entries: [...ITEM, 'find'], kinds: ['sheet'] },
  slides: {
    alone: ['presentations'],
    entries: [...ITEM, 'find'],
    kinds: ['slides'],
  },
  whiteboards: {
    alone: ['boards'],
    entries: [...ITEM, 'find'],
    kinds: ['board'],
  },
  cms: {
    alone: ['cmsCollections', 'cmsEntries'],
    entries: ITEM,
    kinds: ['cms-collection', 'cms-entry'],
  },
  forms: { alone: ['forms'], entries: ITEM, kinds: ['form'] },
  notes: {
    alone: ['notes'],
    entries: ['read', 'add', 'change', 'remove', 'bringBack', 'find'],
    kinds: ['note'],
  },
  contacts: {
    alone: ['contacts', 'findContacts'],
    entries: ['read', 'add', 'change', 'remove', 'bringBack'],
    kinds: ['contact'],
  },
  worlds: {
    alone: ['worlds.booths'],
    entries: [] as string[],
    kinds: [] as string[],
  },
  habits: {
    alone: ['habits.read', 'habits.change'],
    entries: [] as string[],
    kinds: [] as string[],
  },
  lms: {
    alone: [] as string[],
    entries: [] as string[],
    kinds: [] as string[],
  },
  storefront: {
    alone: ['apps.openShop'],
    entries: [] as string[],
    kinds: [] as string[],
  },
};
