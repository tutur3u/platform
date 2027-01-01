// Every word that the ten steps look for, with the source file of Canary 56
// that has it. `lumen.test.mjs` finds each one there. `part` marks a word that
// stands inside a longer text or a template.
const APP = 'apps/desktop/app/src';
const PAGES = 'apps/desktop/app/pages/src/ui';
const at = (file) => (text, part) => ({ text, file, part: Boolean(part) });

const strings = at(`${APP}/main/strings.ts`);
const unsent = at(`${APP}/main/chat/unsent-question.ts`);
const records = at(`${APP}/main/records/changes.ts`);
const memories = at(`${APP}/main/remembered/changes.ts`);
const projects = at(`${APP}/main/projects/words.ts`);
const files = at(`${APP}/main/lumen-data/words.ts`);
const chat = at(`${PAGES}/app/texts/chat.ts`);
const rows = at(`${PAGES}/app/texts/lumen-rows.ts`);
const frame = at(`${PAGES}/app/texts/frame.ts`);
const form = at(`${PAGES}/routes/records/words.ts`);
const memory = at(`${PAGES}/app/texts/remembered.ts`);
const studio = at(`${PAGES}/i18n/en-studio.ts`);
const places = at(`${PAGES}/i18n/en-settings.ts`);

export const SCREEN = {
  go: strings('Go'),
  lumen: frame('Lumen'),
  settings: strings('Settings'),
  close: at(`${PAGES}/i18n/en.ts`)('Close'),
  back: strings('Back'),

  start: chat('What do you want to know?'),
  ask: chat('Ask a question'),
  // The name of the button while no model is set up. The sentence about it
  // comes only after a click on it.
  noModel: chat('Choose a model'),
  partRecords: chat('Records'),
  partMemory: chat('Memory'),

  unsentTitle: unsent('You have unsent text in Chat'),
  unsentBody: unsent('If you quit Tuturuuu now, this text is lost.'),
  quitAnyway: unsent('Quit Anyway'),
  goBack: unsent('Go Back'),

  placeProjects: rows('Projects'),
  placeData: frame('Data and backup'),
  search: places('Search settings'),
  projectsLine: rows(
    'Chat, Records, Graph and Memory show the project that is in use.'
  ),
  dataLine: rows(
    'Saves the records of this project as a file, without chats and original files.'
  ),
  newProject: rows('New project in {workspace}'),
  projectName: rows('Project name'),
  create: rows('Create'),
  openOne: rows('Open {name}'),
  actionsFor: rows('Actions for {name}'),
  rename: rows('Rename'),
  saveName: rows('Save name'),
  remove: rows('Delete…'),
  restoreOne: rows('Restore {name}'),
  deletedProjects: rows('Deleted projects'),
  projectCreated: rows('The project was created.'),
  projectOpened: rows('The project is open now.'),
  projectRenamed: rows('The project was renamed.'),
  projectDeleted: rows('The project was deleted. You can restore it below.'),
  projectRestored: rows('The project was restored.'),
  export: rows('Export'),
  fileSaved: rows('The file is saved.'),

  noRecords: form('No records yet.'),
  addRecord: form('Add record'),
  newRecord: form('New record'),
  editRecord: form('Edit record'),
  edit: form('Edit'),
  save: form('Save changes'),
  cancel: form('Cancel'),
  unsaved: form('You haven’t saved your changes.'),
  keepEditing: form('Keep editing'),
  recordAdded: form('The record was added.'),
  changesSaved: form('Your changes were saved.'),
  recordDeleted: form('The record was deleted.'),
  recordBack: form('The record is back.'),
  undo: form('Undo'),
  deleteRecordTitle: records('Delete “${name}”?', true),
  deleteRecordBody: records(
    'All of its fields and its links go with it. Until you leave Records, you can bring it back with Undo.'
  ),
  yesDelete: records('Delete'),

  noMemories: memory('No memories yet'),
  addMemory: studio('Add memory'),
  memoryTitle: memory('Title'),
  memoryNote: studio('Note'),
  removeMemory: studio('Delete “{name}”'),
  memoryAdded: memory('The memory was added.'),
  memoryDeleted: memory('The memory was deleted.'),
  memoryBack: memory(
    'The memory is back. Chats that picked it have to pick it again.'
  ),
  deleteMemoryBody: memories(
    'Chats stop using this memory. You can bring it back with Undo for up to 5 minutes, while you stay in Memory and Lumen keeps running.'
  ),

  deleteProjectTitle: projects('Delete the project “${name}”?', true),
  counts: projects('Records: ${records} · Chats: ${chats}', true),
  inUseNow: projects(
    'You are using this project now. Another one opens instead.'
  ),
  exportTitle: files('Export “${project}”?', true),
  exportBody: files('The file holds the texts of this project’s records', true),
  chooseWhere: files('Choose Where to Save'),
};

const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
const filled = (key, values) =>
  literal(
    SCREEN[key].text.replace(/\$?\{(\w+)\}/gu, (whole, name) =>
      name in values ? values[name] : whole
    )
  );
/** Exactly this text and nothing else. */
export const only = (key, values = {}) => `^${filled(key, values)}$`;
/** Somewhere in a longer text, such as the body of a question. */
export const within = (key, values = {}) => filled(key, values);
/** An entry of a list, which may have a second line. */
export const row = (name) => `^${literal(name)}(?: |$)`;
export const exact = (name) => `^${literal(name)}$`;

/**
 * What is typed into the search of Settings. Small letters find the same page,
 * and the field itself can't be taken for the entry that it finds.
 */
export const typed = (key) => SCREEN[key].text.toLowerCase();

/** All that is typed. Made up, so the public log may name it. */
export const MADE_UP = {
  question: 'tomato question 123',
  /** The one project of a new library. The app makes it, and nobody types it. */
  first: 'General',
  project: 'Garden',
  renamed: 'Garden 2',
  workspace: 'Personal',
  record: 'Tomatoes',
  changed: 'Tomatoes 2',
  memory: 'Watering',
  memoryText: 'Every morning',
};
