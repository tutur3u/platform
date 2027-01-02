// Every word that the update test looks for on the screen, with the source file
// that has it. `update.test.mjs` finds each one in both builds' commits.
const APP = 'apps/desktop/app/src';
const PAGES = 'apps/desktop/app/pages/src/ui';
const at = (text, file) => ({ text, file });

export const SCREEN = {
  start: at('Start on this Mac', `${APP}/main/this-mac/message-text.ts`),
  nothingToday: at('Nothing planned today.', `${APP}/page/text.ts`),
  addTask: at('Add a task', `${APP}/page/text.ts`),
  newList: at('New list', `${APP}/page/text.ts`),
  go: at('Go', `${APP}/main/strings.ts`),
  apps: at('Apps', `${APP}/main/strings.ts`),
  tasks: at('Tasks', `${APP}/main/strings.ts`),
  notNow: at('Not Now', `${APP}/main/lock/text.ts`),
  findApp: at('Find an app', `${PAGES}/app/texts/apps.ts`),
  docs: at('Docs', `${APP}/shared/apps/words.ts`),
  forms: at('Forms', `${APP}/shared/apps/words.ts`),
  newDocument: at('New document', `${PAGES}/app/texts/docs.ts`),
  documentText: at('Text of the document', `${PAGES}/app/texts/docs.ts`),
  title: at('Title', `${PAGES}/app/texts/office.ts`),
  newForm: at('New form', `${PAGES}/app/texts/forms.ts`),
  formTitle: at('Form title', `${PAGES}/app/texts/forms.ts`),
  description: at('Description', `${PAGES}/app/texts/forms.ts`),
  saved: at('Saved on this Mac', `${PAGES}/app/texts/forms.ts`),
  savedDocs: at('Saved on this Mac', `${PAGES}/app/texts/office.ts`),
  ask: at('Ask a question', `${PAGES}/app/texts/chat.ts`),
  whatsNew: at('What’s new', `${PAGES}/i18n/en.ts`),
  close: at('Close', `${PAGES}/i18n/en.ts`),
};

const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
/** Exactly this word and nothing else. */
export const only = (key) => `^${literal(SCREEN[key].text)}$`;
/** An entry in a sidebar, which may have a second line. */
export const row = (name) => `^${literal(name)}(?: |$)`;

/** All that is typed. Made up, so the public log may name it. */
export const MADE_UP = {
  task: 'Update task one',
  laterTask: 'Update task two',
  noteTitle: 'Note one',
  noteText: 'note words 111',
  formTitle: 'Survey one',
  formText: 'form words 222',
};
