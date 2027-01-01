/** Written out once more, so that a wider list is seen here. */
export const ITEM = ['read', 'add', 'changeSeen', 'remove', 'bringBack'];
export const MAY = {
  calendar: {
    alone: ['calendar.display'],
    entries: [] as string[],
    kinds: [] as string[],
  },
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
    alone: ['habits.read', 'habits.change', 'habits.place'],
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
  track: {
    alone: ['timer.read', 'timer.change', 'apps.onlineTrack'],
    entries: [] as string[],
    kinds: [] as string[],
  },
  tasks: {
    alone: [
      ...['lists', 'counts', 'tasks', 'done'],
      ...['subtasks', 'openBelow', 'finishAll', 'openAgain', 'hasSubtasks'],
      ...['tasksFor', 'putBelow'],
      ...['taskTrash', 'taskChoices', 'apps.onlineTasks'],
    ],
    entries: ['read', 'add', 'change', 'remove', 'bringBack'],
    kinds: ['task', 'list'],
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
