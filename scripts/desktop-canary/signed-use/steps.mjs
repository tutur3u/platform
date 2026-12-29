// What a person does in each app, and what has to be there after the restart.
// Every text is made up. The verbs are explained in `use.mjs`.

/**
 * How macOS reads the tile of an app: its name and its line, as "Forms Build
 * forms". What a person types into the search has no line, and the mark beside
 * the tile has a dot behind the name.
 */
export const tileWords = (name) => `^${name} (?!·)`;

/** Behind the first text in the same field, right before the app quits. */
const FIRST = 'first words 123';
const SECOND = ' second words 456';
const BOTH = `^${FIRST}${SECOND}$`;
const SAVED = ['saved'];

/** Cells are 96 wide and 24 high. The numbers of the rows come before A. */
const GRID = '^Sheet 1$';
const B1 = ['at', GRID, '190', '40'];
const B2 = ['at', GRID, '190', '64'];

export const APPS = {
  forms: {
    name: 'Forms',
    isOpen: '^New form$',
    write: [
      ['press', '^New form$'],
      ['click', '^Form title$'],
      ['type', 'Survey one'],
      ['wait', '^Survey one$'],
      ['click', '^Description$'],
      ['type', FIRST],
      SAVED,
      ['focus', `${FIRST}$`],
    ],
    last: SECOND,
    find: [
      ['see', '^Survey one$'],
      ['press', '^Survey one$'],
    ],
    both: [['see', BOTH]],
    /** What the control has to read in this field: the first text alone. */
    lost: [
      ['click', '^Description$'],
      ['focus', `^${FIRST}$`],
    ],
  },
  cms: {
    name: 'CMS',
    isOpen: '^New section$',
    write: [
      ['press', '^New section$'],
      ['click', '^Name$'],
      ['type', 'Tea'],
      ['press', '^Create$'],
      ['press', '^New content$'],
      ['click', '^Title$'],
      ['type', 'Tea one'],
      ['wait', '^Tea one$'],
      ['click', '^Main body$'],
      ['type', FIRST],
      SAVED,
      ['focus', `${FIRST}$`],
    ],
    last: SECOND,
    find: [
      ['see', '^Tea$'],
      ['press', '^Tea$'],
      ['see', '^Tea one$'],
      ['press', '^Tea one$'],
    ],
    both: [['see', BOTH]],
  },
  sheets: {
    name: 'Sheets',
    isOpen: '^New sheet$',
    write: [
      ['press', '^New sheet$'],
      ['click', '^Title$'],
      ['type', 'Costs one'],
      ['wait', '^Costs one$'],
      B1,
      ['wait', '^B1$'],
      ['type', 'first 123\n'],
      SAVED,
      B2,
      ['wait', '^B2$'],
    ],
    // Without Return, so the cell is still being written.
    last: 'second 456',
    find: [
      ['see', '^Costs one$'],
      ['press', '^Costs one$'],
    ],
    both: [
      B1,
      ['wait', '^B1$'],
      ['see', '^first 123$'],
      B2,
      ['wait', '^B2$'],
      ['see', '^second 456$'],
    ],
  },
  slides: {
    name: 'Slides',
    isOpen: '^New slides$',
    write: [
      ['press', '^New slides$'],
      ['click', '^Title$'],
      ['type', 'Talk one'],
      ['wait', '^Talk one$'],
      ['click', '^Text in Markdown$'],
      ['type', '# first 123'],
      SAVED,
      ['focus', '^# first 123$'],
    ],
    last: '\n\n---\n\n# second 456',
    find: [
      ['see', '^Talk one$'],
      ['press', '^Talk one$'],
    ],
    both: [['see', '^# first 123\\n\\n---\\n\\n# second 456$']],
  },
  whiteboards: {
    name: 'Whiteboards',
    isOpen: '^New whiteboard$',
    write: [
      ['press', '^New whiteboard$'],
      ['click', '^Title$'],
      ['type', 'Board one'],
      ['wait', '^Board one$'],
      // An empty spot, then T for a text, then the place of the text.
      ['spot', '0.6', '0.4'],
      ['type', 't'],
      ['spot', '0.6', '0.4'],
      ['type', 'first 123'],
      ['key', 'escape'],
      SAVED,
      ['type', 't'],
      ['spot', '0.6', '0.65'],
    ],
    last: 'second 456',
    find: [
      ['see', '^Board one$'],
      ['press', '^Board one$'],
      ['pause'],
      ['spot', '0.8', '0.5'],
    ],
    // The board is one picture without words, so its own copy is read.
    both: [['copied', 'first 123', 'second 456']],
  },
  docs: {
    name: 'Docs',
    isOpen: '^New document$',
    write: [
      ['press', '^New document$'],
      ['click', '^Title$'],
      ['type', 'Guide one'],
      ['wait', '^Guide one$'],
      ['click', '^Text of the document$'],
      ['type', FIRST],
      SAVED,
      ['press', '^More for Guide one$'],
      ['press', '^New page inside$'],
      ['pause'],
      ['click', '^Title$'],
      ['type', 'Inside one'],
      ['wait', '^Inside one$'],
      SAVED,
      ['press', '^Guide one$'],
      ['pause'],
      ['click', `^${FIRST}$`],
      ['key', 'end'],
      ['focus', `${FIRST}$`],
    ],
    last: SECOND,
    find: [
      ['see', '^Guide one$'],
      ['unfold', '^Inside one$', '^Pages inside Guide one$'],
      ['see', '^Inside one$'],
      ['press', '^Guide one$'],
    ],
    both: [['see', BOTH]],
  },
};
