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
  vision: {
    alone: [
      ...['vision.state', 'vision.boards', 'vision.find', 'vision.trash'],
      ...['vision.read', 'vision.add', 'vision.changeSeen', 'vision.remove'],
      ...['vision.bringBack', 'vision.erase', 'vision.photos'],
      ...['vision.addPhoto', 'vision.convertPhoto', 'vision.goBack'],
      'vision.startNew',
    ],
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
